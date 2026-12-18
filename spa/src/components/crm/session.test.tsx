// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CrmApp, { useCrmSession } from "./session";
import { getCurrentStaff, type EventRecord } from "../../utils/lib/crm/reads";
import { ContactSection } from "./contacts/SavedContacts";
import { BottomSheet } from "./ui";
import { stubDialog } from "./ui/stubDialog";
import { crmBrowser, storageKey } from "../../utils/lib/crm/browser";

vi.mock("../../utils/lib/crm/browser", async (original) => ({
  ...(await original<typeof import("../../utils/lib/crm/browser")>()),
  crmBrowser: vi.fn(),
}));
vi.mock("../../utils/lib/crm/reads", () => ({ getCurrentStaff: vi.fn() }));

const staff = { id: "staff-1", active: true, auth_user_id: "user", display_name: "Thejas" };
const session = { user: { id: "user" }, access_token: "fixture" };
let notify: (event: string, session: unknown) => void;
const auth = {
  onAuthStateChange(fn: typeof notify) {
    notify = fn;
    fn("INITIAL_SESSION", session);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  },
  admin: { signOut: vi.fn() },
  signInWithPassword: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
};
let current: ReturnType<typeof useCrmSession>;
function Private({ beforeOpen }: { beforeOpen?: Promise<void> }) {
  current = useCrmSession();
  const [draft, setDraft] = React.useState("");
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <p>{current.staff.id}</p>
      <button onClick={current.signOut}>Sign out</button>
      <button
        onClick={async () => {
          if (beforeOpen) await beforeOpen;
          setOpen(true);
        }}
      >
        Edit
      </button>
      <BottomSheet open={open} title="Edit notes" onDismiss={() => setOpen(false)}>
        <input aria-label="Notes" value={draft} onChange={(e) => setDraft(e.target.value)} />
      </BottomSheet>
    </>
  );
}
function show(beforeOpen?: Promise<void>) {
  render(
    <CrmApp>
      <Private beforeOpen={beforeOpen} />
    </CrmApp>,
  );
}
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  localStorage.setItem(storageKey, JSON.stringify(session));
  stubDialog();
  vi.mocked(crmBrowser).mockResolvedValue({ auth } as never);
  auth.getSession.mockResolvedValue({ data: { session } });
  auth.getUser.mockResolvedValue({ data: { user: session.user } });
  vi.mocked(getCurrentStaff).mockResolvedValue(staff);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("discards the private screen if reconciliation detects revoked access", async () => {
  show();
  await screen.findByText(staff.id);
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 403 }));
  await act(async () => expect(await current.recheck()).toBe(false));
  await screen.findByText(/isn’t approved/);
  expect(screen.queryByText(staff.id)).toBeNull();
});

it("keeps the list version stable during a Booking outage and refreshes once on recovery", async () => {
  vi.mocked(fetch).mockRejectedValueOnce(Error("offline")).mockRejectedValueOnce(Error("offline"));
  show();
  await screen.findByText(staff.id);
  const version = current.listVersion;
  expect(current.syncFailed).toBe(true);
  await act(async () => expect(await current.recheck()).toBe(true));
  expect(current.listVersion).toBe(version);
  await act(async () => expect(await current.recheck()).toBe(true));
  expect(current.listVersion).toBe(version + 1);
  expect(current.syncFailed).toBe(false);
});

it("refreshes list stages after reconnecting without a focus event", async () => {
  show();
  await screen.findByText(staff.id);
  const version = current.listVersion;
  window.dispatchEvent(new Event("online"));
  await waitFor(() => expect(current.listVersion).toBe(version + 1));
});

it("uses the verified profile photo and only the last four phone digits for Account", async () => {
  const user = { ...session.user, phone: "919000000002", user_metadata: { picture: "https://example.com/p.jpg" } };
  auth.getUser.mockResolvedValue({ data: { user } });
  show();
  await screen.findByText(staff.id);
  expect(current.avatarUrl).toBe(user.user_metadata.picture);
  expect(current.phoneEnding).toBe("0002");
});

it("requires a session before querying membership", async () => {
  auth.getSession.mockResolvedValue({ data: { session: null } });
  show();
  await screen.findByText("Sign in");
  expect(getCurrentStaff).not.toHaveBeenCalled();
});

async function login() {
  localStorage.removeItem(storageKey);
  auth.getSession.mockResolvedValue({ data: { session: null } });
  show();
  const phone = await screen.findByRole<HTMLInputElement>("textbox", { name: "Mobile number" });
  const password = screen.getByLabelText<HTMLInputElement>("Password");
  const submit = screen.getByRole<HTMLButtonElement>("button", { name: "Sign in" });
  return { user: userEvent.setup(), phone, password, submit };
}

it("offers a labelled mobile login with a masked, revealable password and no private navigation", async () => {
  const { user, phone, password, submit } = await login();
  expect(screen.getByRole("heading", { name: "Sign in to Blue House CRM" })).toBeTruthy();
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.queryByText(staff.id)).toBeNull();
  expect(phone.type).toBe("tel");
  expect(phone.inputMode).toBe("numeric");
  expect(phone.autocomplete).toBe("tel-national");
  expect(screen.getByRole("textbox", { description: /\+91/ })).toBe(phone);
  expect(password.autocomplete).toBe("current-password");
  expect(password.type).toBe("password");
  expect(submit.form?.method).toBe("post");
  await user.type(password, "sample");
  await user.click(screen.getByRole("button", { name: "Show password" }));
  expect(password.type).toBe("text");
  await user.click(screen.getByRole("button", { name: "Hide password" }));
  expect(password.type).toBe("password");
  expect(password.value).toBe("sample");
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
});

it("associates local validation with the field to correct and never truncates invalid numbers", async () => {
  const { user, phone, password, submit } = await login();
  for (const value of ["+91 9000", "5000000000", "+44 9000000002", "90000000023", "90000x00002"]) {
    await user.clear(phone);
    await user.paste(value);
    expect(phone.value).not.toContain("+91");
    await user.click(submit);
    expect(screen.getByRole("alert").textContent).toMatch(/valid 10-digit/);
    expect(screen.getByRole("textbox", { description: /valid 10-digit/ })).toBe(phone);
    expect(phone.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(phone);
  }
  await user.clear(phone);
  await user.type(phone, "9100000002");
  await user.click(submit);
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toMatch(/password/i);
  expect(password.getAttribute("aria-describedby")).toBe(alert.id);
  expect(document.activeElement).toBe(password);
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
});

it("signs in with a US number and remembers the country on this device", async () => {
  localStorage.removeItem("crm-sign-in-country");
  const { user, phone, password, submit } = await login();
  const country = screen.getByRole<HTMLSelectElement>("combobox", { name: "Country code" });
  expect(country.value).toBe("IN");
  await user.selectOptions(country, "US");
  expect(screen.getByRole("textbox", { description: /\+1/ })).toBe(phone);
  await user.type(phone, "9000000002");
  await user.click(submit);
  expect(screen.getByRole("alert").textContent).toBe("Enter a valid 10-digit US mobile number.");
  await user.clear(phone);
  await user.type(phone, "4155550123");
  await user.type(password, "sample");
  auth.signInWithPassword.mockResolvedValueOnce({ error: { status: 400 } });
  await user.click(submit);
  expect(auth.signInWithPassword).toHaveBeenCalledWith({ phone: "+14155550123", password: "sample" });
  expect(phone.value).toBe("(415) 555-0123");
  expect(localStorage.getItem("crm-sign-in-country")).toBe("US");
  cleanup();
  await login();
  await waitFor(() =>
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Country code" }).value).toBe("US"),
  );
  localStorage.removeItem("crm-sign-in-country");
});

it("switches to India when a +91 number is pasted", async () => {
  localStorage.setItem("crm-sign-in-country", "US");
  const { user, phone } = await login();
  await waitFor(() => expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("US"));
  await user.click(phone);
  await user.paste("+91 90000 00002");
  expect(screen.getByRole<HTMLSelectElement>("combobox").value).toBe("IN");
  expect(phone.value).toBe("90000 00002");
  localStorage.removeItem("crm-sign-in-country");
});

it("keeps field-specific guidance when the other field changes", async () => {
  const { user, phone, password, submit } = await login();
  await user.click(submit);
  await user.type(password, "sample");
  expect(screen.getByRole("textbox", { description: /valid 10-digit/ })).toBe(phone);
  expect(phone.getAttribute("aria-invalid")).toBe("true");
  await user.type(phone, "9000000002");
  expect(screen.queryByRole("alert")).toBeNull();

  await user.clear(password);
  await user.click(submit);
  await user.clear(phone);
  expect(screen.getByRole("alert").textContent).toBe("Enter your password.");
  expect(password.getAttribute("aria-invalid")).toBe("true");
  expect(password.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  await user.type(password, "sample");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
});

it("submits a prefixed paste once, keeps the number on error and retries through the staff gate", async () => {
  const { user, phone, password, submit } = await login();
  let rejectDetails!: () => void;
  auth.signInWithPassword.mockImplementationOnce(
    () => new Promise((resolve) => (rejectDetails = () => resolve({ error: { status: 400 } }))),
  );
  await user.click(phone);
  await user.paste("+91 90000 00002");
  expect(phone.value.replace(/\s/g, "")).toBe("9000000002");
  await user.type(password, "first");
  await user.click(screen.getByRole("button", { name: "Show password" }));
  await user.tab();
  expect(document.activeElement).toBe(submit);
  await user.keyboard("{Enter}");
  expect(submit.disabled).toBe(true);
  expect(password.type).toBe("password");
  fireEvent.submit(submit.form!);
  await user.click(submit);
  expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
  expect(auth.signInWithPassword).toHaveBeenCalledWith({ phone: "+919000000002", password: "first" });
  await act(async () => rejectDetails());
  expect(screen.getByRole("alert").textContent).toBe("Check your mobile number and password.");
  expect(document.activeElement).toBe(submit);
  expect(screen.getByRole("textbox", { description: /Check your mobile/ })).toBe(phone);
  expect(password.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(phone.value).toBe("90000 00002");
  expect(getCurrentStaff).not.toHaveBeenCalled();

  await user.clear(password);
  await user.type(password, "second");
  expect(screen.queryByRole("alert")).toBeNull();
  auth.signInWithPassword.mockResolvedValueOnce({ data: { session }, error: null });
  // A password manager and the user can submit before the next render.
  await act(async () => {
    fireEvent.submit(submit.form!);
    fireEvent.submit(submit.form!);
  });
  expect(auth.signInWithPassword).toHaveBeenCalledTimes(2);
  expect(auth.signInWithPassword).toHaveBeenLastCalledWith({ phone: "+919000000002", password: "second" });
  expect(submit.disabled).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText(staff.id)).toBeNull();
  auth.getSession.mockResolvedValue({ data: { session } });
  act(() => notify("SIGNED_IN", session));
  await screen.findByText(staff.id);
});

it.each(["returned", "thrown"])("keeps native autofill on a %s connection error", async (failure) => {
  const { user, phone, password, submit } = await login();
  if (failure === "returned") {
    auth.signInWithPassword.mockResolvedValueOnce({ data: { session: null }, error: { status: 0 } });
  } else {
    auth.signInWithPassword.mockRejectedValueOnce(Error("offline"));
  }
  phone.value = "+919100000002";
  password.value = "autofilled";
  // Password managers can submit without leaving focus on any control.
  fireEvent.submit(submit.form!);
  expect(auth.signInWithPassword).toHaveBeenCalledWith({ phone: "+919100000002", password: "autofilled" });
  expect((await screen.findByRole("alert")).textContent).toBe("Couldn’t sign in. Check your connection and try again.");
  expect(phone.value).toBe("91000 00002");
  expect(phone.getAttribute("aria-invalid")).not.toBe("true");
  expect(submit.disabled).toBe(false);
  expect(document.activeElement).toBe(submit);
  await user.type(phone, "0");
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each([null, { ...staff, active: false }, { ...staff, auth_user_id: "someone-else" }])(
  "rejects absent, inactive or mismatched membership",
  async (row) => {
    vi.mocked(getCurrentStaff).mockResolvedValue(row);
    show();
    await screen.findByText(/isn’t approved/);
    expect(screen.queryByText(staff.id)).toBeNull();
  },
);
it("distinguishes a failed lookup from denial, retries and rechecks on focus", async () => {
  vi.mocked(getCurrentStaff).mockRejectedValueOnce(Error());
  show();
  await screen.findByText(/Couldn’t verify/);
  await userEvent.click(screen.getByText("Try again"));
  await screen.findByText(staff.id);
  vi.mocked(getCurrentStaff).mockResolvedValue(null);
  window.dispatchEvent(new Event("focus"));
  await screen.findByText(/isn’t approved/);
  expect(screen.queryByText(staff.id)).toBeNull();
});
it("drops private views immediately and ignores an old response after logout", async () => {
  show();
  await screen.findByText(staff.id);
  let resolve!: (value: typeof staff) => void;
  vi.mocked(getCurrentStaff).mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(resolve).toBeDefined());
  act(() => notify("SIGNED_OUT", null));
  expect(screen.queryByText(staff.id)).toBeNull();
  await act(async () => resolve(staff));
  expect(screen.getByText("Sign in")).toBeTruthy();
});

async function edit() {
  show();
  await userEvent.click(await screen.findByText("Edit"));
  const input = screen.getByRole("textbox", { name: "Notes" });
  await userEvent.type(input, "private draft");
  return input;
}

it("drops credentials and the open editor before a stalled local revocation", async () => {
  const input = await edit();
  localStorage.setItem("booking", "unchanged");
  auth.admin.signOut.mockImplementation(() => {
    expect(input.isConnected).toBe(false);
    expect(localStorage.getItem(storageKey)).toBeNull();
    return new Promise(() => {});
  });
  await userEvent.click(screen.getByText("Sign out"));
  expect(auth.admin.signOut).toHaveBeenCalledWith(session.access_token, "local");
  expect(screen.getByText("Sign in")).toBeTruthy();
  expect(localStorage.getItem("booking")).toBe("unchanged");
  auth.getSession.mockResolvedValue({ data: { session: null } });
  act(() => notify("TOKEN_REFRESHED", session));
  await waitFor(() => expect(auth.getSession).toHaveBeenCalledTimes(2));
  expect(screen.queryByText(staff.id)).toBeNull();
});

it("ignores a pending staff check after another tab signs out", async () => {
  const input = await edit();
  let resolve!: (value: typeof staff) => void;
  vi.mocked(getCurrentStaff).mockImplementationOnce(() => new Promise((r) => (resolve = r)));
  let checking!: Promise<boolean>;
  act(() => {
    checking = current.recheck();
  });
  await waitFor(() => expect(resolve).toBeDefined());
  localStorage.removeItem(storageKey);
  act(() => window.dispatchEvent(new StorageEvent("storage", { key: storageKey })));
  expect(input.isConnected).toBe(false);
  expect(screen.getByText("Sign in")).toBeTruthy();
  resolve(staff);
  expect(await checking).toBe(false);
  expect(screen.queryByText(staff.id)).toBeNull();
});

it("detaches the editor and closes its modal until the same staff member is verified", async () => {
  const input = await edit();
  const trigger = screen.getByText("Edit");
  const dialog = screen.getByRole("dialog") as HTMLDialogElement;
  vi.mocked(getCurrentStaff).mockRejectedValueOnce(Error("offline"));
  await act(async () => expect(await current.recheck()).toBe(false));
  expect(screen.getByText(/Couldn’t verify/)).toBeTruthy();
  expect(screen.queryByDisplayValue("private draft")).toBeNull();
  expect(dialog.open).toBe(false);
  expect(input.isConnected).toBe(false);
  expect(input.closest("[hidden][inert]")).toBeTruthy();
  await userEvent.click(screen.getByText("Try again"));
  expect(await screen.findByDisplayValue("private draft")).toBe(input);
  expect(screen.getByRole("dialog")).toBe(dialog);
  expect(dialog.open).toBe(true);
  await userEvent.click(screen.getByLabelText("Close"));
  expect(document.activeElement).toBe(trigger);
});

it("restores nested contacts and their sheet in order after a same-staff focus check", async () => {
  const event = {
    contacts: [
      { id: "one", is_primary: true, person: { full_name: "Meera", phone_e164: "+919888811482" } },
      { id: "two", is_primary: false, person: { full_name: "Nisha", phone_e164: "+919888811615" } },
    ],
    follow_ups: [],
  } as unknown as EventRecord;
  render(
    <CrmApp>
      <ContactSection event={event} onChanged={vi.fn()} save={vi.fn()} />
    </CrmApp>,
  );
  const trigger = await screen.findByLabelText("Edit contacts");
  await userEvent.click(trigger);
  const edit = screen.getByLabelText("Edit Nisha");
  await userEvent.click(edit);
  const name = screen.getByLabelText("Full name");
  await userEvent.type(name, " draft");
  const remove = screen.getByText("Remove from event");
  await userEvent.click(remove);
  const close = screen.getByLabelText("Close");
  close.focus();
  const dialogs = screen.getAllByRole("dialog") as HTMLDialogElement[];
  expect(dialogs).toHaveLength(3);
  const opens = dialogs.map((dialog) => vi.spyOn(dialog, "showModal"));

  const check = Promise.withResolvers<typeof staff>();
  vi.mocked(getCurrentStaff).mockReturnValueOnce(check.promise);
  window.dispatchEvent(new Event("focus"));
  // The staff check replaces the private tree with its own screen.
  await screen.findByRole("heading", { name: "Blue House CRM" });
  screen.getByRole("status", { name: "Loading" });
  expect(dialogs.every((dialog) => !dialog.isConnected && !dialog.open)).toBe(true);
  expect(screen.queryByDisplayValue("Nisha draft")).toBeNull();
  await act(async () => check.resolve(staff));
  expect(dialogs.every((dialog) => dialog.isConnected && dialog.open)).toBe(true);
  const [parent, editor, sheet] = opens.map((open) => open.mock.invocationCallOrder[0]);
  expect(parent).toBeLessThan(editor);
  expect(editor).toBeLessThan(sheet);
  expect(document.activeElement).toBe(close);
  await userEvent.click(close);
  expect(document.activeElement).toBe(remove);
  expect(screen.getByDisplayValue("Nisha draft")).toBe(name);
  await userEvent.click(within(screen.getByRole("dialog", { name: "Edit contact" })).getByLabelText("Back"));
  expect(document.activeElement).toBe(edit);
  await userEvent.click(screen.getByLabelText("Back"));
  expect(document.activeElement).toBe(trigger);
});

it("defers a sheet requested by a late match until the detached tree is verified again", async () => {
  let match!: () => void;
  show(new Promise<void>((resolve) => (match = resolve)));
  const trigger = await screen.findByText("Edit");
  await userEvent.click(trigger);

  let verify!: (value: typeof staff) => void;
  vi.mocked(getCurrentStaff).mockImplementationOnce(() => new Promise((resolve) => (verify = resolve)));
  let checking!: Promise<boolean>;
  act(() => {
    checking = current.recheck();
  });
  await waitFor(() => expect(verify).toBeDefined());
  expect(trigger.isConnected).toBe(false);
  await act(async () => match());

  const dialog = trigger.closest("[hidden][inert]")!.querySelector("dialog")!;
  expect(dialog.open).toBe(false);
  expect(screen.queryByText("Edit notes")).toBeNull();
  await act(async () => {
    verify(staff);
    expect(await checking).toBe(true);
  });
  expect(screen.getByRole("dialog", { name: "Edit notes" })).toBe(dialog);
  expect(dialog.open).toBe(true);
  await userEvent.click(screen.getByLabelText("Close"));
  expect(dialog.isConnected).toBe(false);
});

it("forgets a detached draft on denial, even if the same staff member is later approved", async () => {
  await edit();
  vi.mocked(getCurrentStaff).mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(null);
  await act(async () => expect(await current.recheck()).toBe(false));
  await userEvent.click(screen.getByText("Try again"));
  await screen.findByText(/isn’t approved/);
  await userEvent.click(screen.getByText("Try again"));
  await userEvent.click(await screen.findByText("Edit"));
  expect(screen.queryByDisplayValue("private draft")).toBeNull();
});

it("forgets a draft immediately on an account switch even when verification fails", async () => {
  const input = await edit();
  const next = { user: { id: "new-user" }, access_token: "new-token" };
  localStorage.setItem(storageKey, JSON.stringify(next));
  auth.getSession.mockRejectedValueOnce(Error("offline"));
  act(() =>
    window.dispatchEvent(new StorageEvent("storage", { key: storageKey, newValue: JSON.stringify(next) })),
  );
  expect(input.isConnected).toBe(false);
  await screen.findByText(/Couldn’t verify/);
  localStorage.setItem(storageKey, JSON.stringify(session));
  act(() => notify("SIGNED_IN", session));
  await userEvent.click(await screen.findByText("Edit"));
  expect(screen.queryByDisplayValue("private draft")).toBeNull();
});

it("increments listVersion only on successful focus and pageshow checks", async () => {
  const input = await edit();
  const { recheck, listVersion } = current;
  await act(async () => expect(await recheck()).toBe(true));
  expect(current.recheck).toBe(recheck);
  expect(current.listVersion).toBe(listVersion);
  vi.mocked(getCurrentStaff).mockRejectedValueOnce(Error("offline"));
  window.dispatchEvent(new Event("focus"));
  await screen.findByText(/Couldn’t verify/);
  await userEvent.click(screen.getByText("Try again"));
  await screen.findByText(staff.id);
  expect(current.listVersion).toBe(listVersion);
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(current.listVersion).toBe(listVersion + 1));
  act(() => window.dispatchEvent(new Event("pagehide")));
  expect(input.isConnected).toBe(false);
  window.dispatchEvent(new Event("pageshow"));
  await waitFor(() => expect(current.listVersion).toBe(listVersion + 2));
  expect(screen.getByDisplayValue("private draft")).toBe(input);
});

it("keeps the page detached until pageshow and refreshes lists across a concurrent token event", async () => {
  const input = await edit();
  const version = current.listVersion;
  act(() => {
    window.dispatchEvent(new Event("pagehide"));
    notify("TOKEN_REFRESHED", session);
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(input.isConnected).toBe(false);
  act(() => {
    window.dispatchEvent(new Event("pageshow"));
    notify("TOKEN_REFRESHED", session);
  });
  await waitFor(() => expect(current.listVersion).toBe(version + 1));
  expect(screen.getByDisplayValue("private draft")).toBe(input);
});

it("mounts a fresh editor if reapproval resolves to a different staff record", async () => {
  const input = await edit();
  vi.mocked(getCurrentStaff).mockRejectedValueOnce(Error("offline"));
  await act(async () => expect(await current.recheck()).toBe(false));
  vi.mocked(getCurrentStaff).mockResolvedValue({ ...staff, id: "staff-2" });
  await userEvent.click(screen.getByText("Try again"));
  await screen.findByText("staff-2");
  expect(input.isConnected).toBe(false);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("rejects an otherwise successful check when logout precedes the storage event", async () => {
  const input = await edit();
  vi.mocked(getCurrentStaff).mockImplementationOnce(async () => {
    localStorage.removeItem(storageKey);
    return staff;
  });
  await act(async () => expect(await current.recheck()).toBe(false));
  expect(input.isConnected).toBe(false);
  expect(screen.getByText("Sign in")).toBeTruthy();
});
