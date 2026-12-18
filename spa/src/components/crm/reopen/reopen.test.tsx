// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stubDialog } from "../ui/stubDialog";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { parseReopen } from "../../../utils/lib/crm/contracts";
import { ReopenSheet } from ".";

const staff = {
  id: crypto.randomUUID(),
  display_name: "Tejas",
  auth_user_id: crypto.randomUUID(),
  active: true,
};
const second = { ...staff, id: crypto.randomUUID(), display_name: "Indhu" };
const session = {
  staff,
  recheck: vi.fn(),
  client: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: staff.auth_user_id }, access_token: "fixture" } },
      }),
    },
  },
};
vi.mock("../session", () => ({ useCrmSession: () => session }));
vi.mock("../../../utils/lib/crm/reads", () => ({
  listActiveStaff: vi.fn(),
  // The membership lookup notices a staff record now linked to another account.
  assertCurrentStaff: vi.fn(async () => {
    throw Object.assign(new Error("Staff access changed"), { code: "42501" });
  }),
}));
const customer = crypto.randomUUID();
const planner = crypto.randomUUID();
const loss = {
  id: crypto.randomUUID(),
  previous_stage: "quote_sent" as const,
  owner_staff_id: second.id,
  amount_paise: 0,
  gst: null,
  kind: "no_response" as const,
  reason: null,
  note: null,
  occurred_at: "2026-12-17T11:15Z",
  actor: { display_name: "Tejas" },
};
const event = {
  id: crypto.randomUUID(),
  revision: 9,
  stage: "lost",
  loss,
  functions: [] as EventRecord["functions"],
  contacts: [
    { id: customer, is_primary: true, person: { full_name: "Asha", phone_e164: "+919876543210" } },
    { id: planner, is_primary: false, person: { full_name: "Planner", phone_e164: "+919876543211" } },
  ],
} as EventRecord;
const request = vi.fn();
const readLatest = vi.fn<(signal: AbortSignal) => Promise<EventRecord>>();
const onChanged = vi.fn(),
  onDismiss = vi.fn(),
  onPending = vi.fn();
const props = { event, readLatest, onDismiss, onChanged, onPending };
const button = (name = "Reopen inquiry") => screen.getByRole("button", { name }) as HTMLButtonElement;
const date = () =>
  fireEvent.change(screen.getByLabelText("Reminder date"), { target: { value: "2027-01-01" } });
async function open(quoted = true) {
  render(
    <ReopenSheet
      {...props}
      event={quoted ? event : { ...event, loss: { ...loss, amount_paise: null, previous_stage: "new_inquiry" } }}
    />,
  );
  return (await screen.findByLabelText("Event owner")) as HTMLSelectElement;
}
beforeEach(() => {
  stubDialog();
  vi.stubGlobal("fetch", request);
  vi.mocked(listActiveStaff).mockResolvedValue([staff, second]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
it("reveals the whole recipient outline above sticky actions and the owner on reverse Tab", async () => {
  let resize = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    unobserve() {}
    disconnect = disconnect;
  });
  const user = userEvent.setup();
  const owner = await open();
  const recipient = screen.getByLabelText("Who should we contact?");
  const sheet = screen.getByRole("dialog");
  const actions = button().closest<HTMLElement>("[data-sheet-actions]")!;
  actions.style.position = "sticky";
  Object.defineProperty(actions, "offsetHeight", { value: 62 });
  // jsdom has no layout. Model the 390 × 320 sheet with the native select at y=298–320.
  const viewport = vi.spyOn(sheet, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 32, 390, 288));
  const ownerLabel = owner.closest("label")!;
  const recipientLabel = recipient.closest("label")!;
  let ownerTop = 100;
  ownerLabel.getBoundingClientRect = () => new DOMRect(24, ownerTop - sheet.scrollTop, 342, 66);
  recipientLabel.getBoundingClientRect = () => new DOMRect(24, 267 - sheet.scrollTop, 342, 66);
  function expectVisible(label: HTMLElement) {
    const box = label.getBoundingClientRect();
    const bounds = sheet.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(bounds.top + 3);
    expect(box.bottom).toBeLessThanOrEqual(bounds.bottom - actions.offsetHeight - 3);
  }
  owner.focus();
  expect(sheet.scrollTop).toBe(0);
  await user.tab();
  expect(document.activeElement).toBe(recipient);
  expectVisible(recipientLabel);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(owner);
  expectVisible(ownerLabel);
  viewport.mockReturnValue(new DOMRect(0, 24, 390, 216));
  ownerTop = 194;
  resize();
  expectVisible(ownerLabel);
  cleanup();
  expect(disconnect).toHaveBeenCalled();
});
it("shows the original zero, requires an explicit date and cancels silently", async () => {
  expect((await open()).value).toBe(second.id);
  expect(screen.getByText(/Asha.*₹0/)).toBeTruthy();
  expect(button().disabled).toBe(true);
  date();
  expect(button().disabled).toBe(false);
  fireEvent.click(button("Cancel"));
  expect(onDismiss).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
});
it("requires choosing a new owner if the recorded one is no longer eligible", async () => {
  vi.mocked(listActiveStaff).mockResolvedValue([staff]);
  const owner = await open(false);
  expect(screen.getByText(/Return to New inquiry/)).toBeTruthy();
  expect(screen.queryByText(/₹/)).toBeNull();
  expect(owner.value).toBe("");
  date();
  expect(button().disabled).toBe(true);
  fireEvent.change(owner, { target: { value: staff.id } });
  expect(button().disabled).toBe(false);
  fireEvent.change(screen.getByLabelText("Time (IST)"), { target: { value: "" } });
  expect(button().disabled).toBe(true);
});
it("freezes and retries the same reviewed loss and IST reminder after a lost response", async () => {
  request
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(Response.json({ id: "saved", replayed: true }));
  const owner = await open();
  fireEvent.change(owner, { target: { value: staff.id } });
  date();
  fireEvent.click(button());
  await screen.findByText(/Couldn’t confirm/);
  expect(owner.disabled).toBe(true);
  expect(onChanged).not.toHaveBeenCalled();
  fireEvent.click(button("Retry reopening"));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("replayed"));
  const body = request.mock.calls[0][1].body;
  expect(request.mock.calls[1][1].body).toBe(body);
  expect(parseReopen(JSON.parse(body))).toMatchObject({
    revision: 9,
    loss_id: loss.id,
    owner_staff_id: staff.id,
    item: { due_at: "2027-01-01T10:00+05:30", recipient_contact_id: customer, assignee_staff_id: second.id },
  });
});
it("rechecks access and exits without reusing a denied request", async () => {
  request.mockResolvedValueOnce(Response.json({ kind: "denied" }, { status: 403 }));
  await open();
  date();
  fireEvent.click(button());
  await screen.findByRole("alert");
  expect(session.recheck).toHaveBeenCalledOnce();
  fireEvent.click(button("Refresh event"));
  expect(onChanged).toHaveBeenCalledWith("refresh");
  expect(readLatest).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
});

async function conflict() {
  request.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  await open();
  fireEvent.change(screen.getByLabelText("Who should we contact?"), { target: { value: planner } });
  fireEvent.change(screen.getByLabelText("Note · Optional"), { target: { value: "Discuss the menu" } });
  date();
  fireEvent.click(button());
  fireEvent.click(await screen.findByRole("button", { name: "Refresh event" }));
}

const refreshed = { ...event, revision: 10 };
const [primary, additional] = event.contacts;
it("keeps a corrected phone visible across another refresh until the rep chooses a contact", async () => {
  const phone = "+919876543219";
  const corrected = { ...additional, person: { ...additional.person, phone_e164: phone } };
  const first = { ...refreshed, contacts: [primary, corrected] };
  const next = { ...first, revision: 11, notes: "Two cars" };
  readLatest.mockResolvedValueOnce(first).mockResolvedValueOnce(next);
  const view = render(<ReopenSheet {...props} />);
  fireEvent.change(await screen.findByLabelText("Who should we contact?"), { target: { value: planner } });
  view.rerender(<ReopenSheet {...props} event={first} />);
  fireEvent.click(button("Refresh event"));
  await screen.findByRole("checkbox");
  expect(screen.getByRole("alert").textContent).toContain(phone);
  view.rerender(<ReopenSheet {...props} event={next} />);
  expect(document.activeElement).toBe(screen.getByRole("alert"));
  fireEvent.click(button("Refresh event"));
  const consent = (await screen.findByRole("checkbox")) as HTMLInputElement;
  expect(screen.getByRole("alert").textContent).toContain(phone);
  expect(screen.getByText(/Two cars/)).toBeTruthy();
  expect(consent.disabled).toBe(true);
  const recipient = screen.getByLabelText("Who should we contact?") as HTMLSelectElement;
  expect(recipient.value).toBe("");
  fireEvent.change(recipient, { target: { value: planner } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(consent.disabled).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it("keeps the displayed recipient on an untouched form when the primary changes", async () => {
  const latest = { ...refreshed, contacts: [{ ...additional, is_primary: true }, { ...primary, is_primary: false }] };
  readLatest.mockResolvedValueOnce(latest);
  const view = render(<ReopenSheet {...props} />);
  await screen.findByLabelText("Event owner");
  view.rerender(<ReopenSheet {...props} event={latest} />);
  fireEvent.click(button("Refresh event"));
  await screen.findByRole("checkbox");
  expect(screen.getByText(/New primary contact · Planner/)).toBeTruthy();
  expect((screen.getByLabelText("Who should we contact?") as HTMLSelectElement).value).toBe(customer);
  expect((screen.getByLabelText("Reminder date") as HTMLInputElement).value).toBe("");
  expect(button().disabled).toBe(true);
  expect(request).not.toHaveBeenCalled();
});

it("distinguishes a rejected unchanged loss from a failed read and only retries the read", async () => {
  readLatest.mockResolvedValueOnce(event).mockResolvedValueOnce(refreshed);
  await conflict();
  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(screen.getByRole("alert").textContent).toContain("No newer event");
  expect(screen.getByDisplayValue("Discuss the menu")).toBeTruthy();
  expect(screen.queryByRole("checkbox")).toBeNull();
  fireEvent.submit(retry.closest("form")!);
  fireEvent.click(retry);
  await screen.findByRole("checkbox");
  expect(button().disabled).toBe(true);
  expect(request).toHaveBeenCalledOnce();
});

it("can retry a timed-out refresh even when the first read settles late", async () => {
  const pending = Promise.withResolvers<EventRecord>();
  readLatest.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(refreshed);
  request.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  await open();
  date();
  fireEvent.click(button());
  const refresh = await screen.findByRole("button", { name: "Refresh event" });
  vi.useFakeTimers();
  fireEvent.click(refresh);
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  vi.useRealTimers();
  expect(readLatest.mock.calls[0][0].aborted).toBe(true);
  fireEvent.click(button("Try again"));
  await screen.findByRole("checkbox");
  await act(async () => pending.resolve({ ...event, stage: "quote_sent", loss: undefined }));
  expect(screen.getByDisplayValue("2027-01-01")).toBeTruthy();
  expect(button().disabled).toBe(true);
  expect(request).toHaveBeenCalledOnce();
});

it.each([
  ["removed", [primary]],
  ["relinked", [primary, { ...additional, id: crypto.randomUUID() }]],
  ["different person", [primary, { ...additional, person_id: crypto.randomUUID() }]],
  ["changed name", [primary, { ...additional, person: { ...additional.person, full_name: "Someone else" } }]],
  ["changed phone", [primary, { ...additional, person: { ...additional.person, phone_e164: "+919876543219" } }]],
] as const)("requires an explicit contact choice after a %s, never defaulting to the primary", async (_, contacts) => {
  readLatest.mockResolvedValueOnce({ ...refreshed, contacts: [...contacts] });
  await conflict();
  const confirm = (await screen.findByRole("checkbox")) as HTMLInputElement;
  expect(confirm.disabled).toBe(true);
  const recipient = screen.getByLabelText("Who should we contact?") as HTMLSelectElement;
  expect(recipient.value).toBe("");
  const warning = screen.getByRole("alert").textContent;
  const current = contacts.find((contact) => contact.id === planner);
  if (current) expect(warning).toContain(current.person.phone_e164);
  else expect(warning).toContain("contact was removed");
  expect(screen.getByDisplayValue("Discuss the menu")).toBeTruthy();
  fireEvent.submit(button().closest("form")!);
  expect(request).toHaveBeenCalledOnce();
  fireEvent.change(recipient, { target: { value: customer } });
  expect(button().disabled).toBe(true);
  fireEvent.click(confirm);
  request.mockResolvedValueOnce(Response.json({ id: "saved" }));
  fireEvent.click(button());
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("saved"));
  expect(parseReopen(JSON.parse(request.mock.calls[1][1].body))).toMatchObject({
    revision: 10, item: { recipient_contact_id: customer, note: "Discuss the menu" },
  });
});

it("keeps the selected person when the primary changes and rechecks both staff choices after a failed read", async () => {
  vi.mocked(listActiveStaff)
    .mockResolvedValueOnce([staff, second])
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue([staff]);
  readLatest.mockResolvedValueOnce({
    ...refreshed,
    contacts: [
      { ...primary, id: crypto.randomUUID(), person: { ...primary.person, full_name: "New primary" } },
      { ...primary, is_primary: false },
      additional,
    ],
  });
  await conflict();
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  const confirm = (await screen.findByRole("checkbox")) as HTMLInputElement;
  expect(screen.getByText(/New primary contact · New primary/)).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("status"));
  expect(screen.getByDisplayValue("Discuss the menu")).toBeTruthy();
  expect((screen.getByLabelText("Who should we contact?") as HTMLSelectElement).value).toBe(planner);
  const owner = screen.getByLabelText("Event owner") as HTMLSelectElement;
  const assignee = screen.getByLabelText("Who will follow up?") as HTMLSelectElement;
  expect([owner.value, assignee.value]).toEqual(["", ""]);
  fireEvent.change(owner, { target: { value: staff.id } });
  expect(confirm.disabled).toBe(true);
  fireEvent.change(assignee, { target: { value: staff.id } });
  fireEvent.click(confirm);
  expect(button().disabled).toBe(false);
  fireEvent.click(button("Cancel"));
  expect(onDismiss).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
});

it.each([
  { ...refreshed, stage: "quote_sent", loss: undefined },
  { ...refreshed, stage: "converted", loss: undefined },
  { ...refreshed, loss: { ...loss, id: crypto.randomUUID() } },
  { ...refreshed, id: crypto.randomUUID() },
] as const)("stops if a refresh no longer identifies the original loss ($stage)", async (latest) => {
  readLatest.mockResolvedValueOnce(latest);
  await conflict();
  await screen.findByText(/draft hasn’t been applied/);
  expect(screen.queryByDisplayValue("Discuss the menu")).toBeNull();
  expect(screen.queryByRole("button", { name: "Reopen inquiry" })).toBeNull();
  fireEvent.click(button("View event"));
  expect(onDismiss).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
});

it("drops the frozen retry on a definite conflict and requires fresh consent after each refresh", async () => {
  readLatest.mockResolvedValueOnce(refreshed).mockResolvedValueOnce({ ...event, revision: 11 });
  request
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  await open();
  date();
  fireEvent.click(button());
  fireEvent.click(await screen.findByRole("button", { name: "Retry reopening" }));
  await screen.findByText(/This event changed/);
  expect(request.mock.calls[0][1].body).toBe(request.mock.calls[1][1].body);
  fireEvent.click(button("Refresh event"));
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.click(button());
  fireEvent.click(await screen.findByRole("button", { name: "Refresh event" }));
  const consent = (await screen.findByRole("checkbox")) as HTMLInputElement;
  expect(consent.checked).toBe(false);
  expect(button().disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(3);
  expect(parseReopen(JSON.parse(request.mock.calls[2][1].body)).revision).toBe(10);
});

it("rechecks access instead of restoring an editable form for a different staff account", async () => {
  vi.mocked(listActiveStaff)
    .mockResolvedValueOnce([staff, second])
    .mockResolvedValue([{ ...staff, auth_user_id: crypto.randomUUID() }, second]);
  readLatest.mockResolvedValueOnce(refreshed);
  await conflict();
  await screen.findByText(/Couldn’t load active staff/);
  expect(session.recheck).toHaveBeenCalledOnce();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Reopen inquiry" })).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});

it("does not erase an assignee if a second update arrives while staff are unavailable", async () => {
  vi.mocked(listActiveStaff).mockResolvedValueOnce([staff, second]).mockRejectedValueOnce(Error("offline"));
  readLatest.mockResolvedValueOnce(refreshed).mockResolvedValueOnce({ ...refreshed, revision: 11 });
  request.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  const view = render(<ReopenSheet {...props} />);
  const field = await screen.findByLabelText("Who will follow up?");
  fireEvent.change(field, { target: { value: staff.id } });
  date();
  fireEvent.click(button());
  fireEvent.click(await screen.findByRole("button", { name: "Refresh event" }));
  await screen.findByText(/Couldn’t load active staff/);
  view.rerender(<ReopenSheet {...props} event={{ ...refreshed, revision: 11 }} />);
  fireEvent.click(button("Refresh event"));
  const restored = (await screen.findByLabelText("Who will follow up?")) as HTMLSelectElement;
  expect(restored.value).toBe(staff.id);
  expect(request).toHaveBeenCalledOnce();
});

it("does not retry an uncertain command after another loss arrives", async () => {
  request.mockRejectedValueOnce(Error("offline"));
  const view = render(<ReopenSheet {...props} />);
  await screen.findByLabelText("Event owner");
  date();
  fireEvent.click(button());
  await screen.findByText("Retry reopening");
  const newer = { ...refreshed, loss: { ...loss, id: crypto.randomUUID() } };
  view.rerender(<ReopenSheet {...props} event={newer} />);
  expect(screen.queryByText("Retry reopening")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("loss decision changed");
  expect(request).toHaveBeenCalledOnce();
});

it("ignores a late refresh after the sheet unmounts", async () => {
  const pending = Promise.withResolvers<EventRecord>();
  readLatest.mockReturnValueOnce(pending.promise);
  await conflict();
  expect(screen.getByText("Refreshing event…")).toBeTruthy();
  const [signal] = readLatest.mock.calls[0];
  fireEvent.click(button("Cancel"));
  expect(onChanged).toHaveBeenCalledWith("refresh");
  cleanup();
  expect(signal.aborted).toBe(true);
  await act(async () => pending.resolve(refreshed));
  expect(request).toHaveBeenCalledOnce();
  expect(listActiveStaff).toHaveBeenCalledOnce();
});

it("keeps the reviewed revision across a refresh and blocks a second submission", async () => {
  let resolve!: (response: Response) => void;
  request.mockReturnValueOnce(
    new Promise<Response>((done) => {
      resolve = done;
    }),
  );
  const view = render(<ReopenSheet {...props} />);
  await screen.findByLabelText("Event owner");
  date();
  const form = button().closest("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  view.rerender(
    <ReopenSheet {...props} event={{ ...event, revision: 10, loss: { ...loss, id: crypto.randomUUID() } }} />,
  );
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({ loss_id: loss.id, revision: 9 });
  resolve(Response.json({ kind: "stale" }, { status: 409 }));
  await screen.findByRole("alert");
  expect(onChanged).not.toHaveBeenCalled();
});
it("retries a staff lookup without sending a command", async () => {
  vi.mocked(listActiveStaff).mockRejectedValueOnce(new Error());
  render(<ReopenSheet {...props} />);
  await screen.findByRole("alert");
  fireEvent.click(button("Try again"));
  await screen.findByLabelText("Event owner");
  expect(request).not.toHaveBeenCalled();
});

it("never starts a late POST after the event changes during staff verification", async () => {
  const original = session.client.auth.getSession;
  const answer = await original();
  let finish!: (value: typeof answer) => void;
  const check = vi.spyOn(session.client.auth, "getSession").mockImplementationOnce(
    () =>
      new Promise((done) => {
        finish = done;
      }),
  );
  const view = render(<ReopenSheet {...props} />);
  await screen.findByLabelText("Event owner");
  date();
  fireEvent.click(button());
  expect(check).toHaveBeenCalledOnce();
  view.rerender(<ReopenSheet {...props} event={{ ...event, revision: 10, stage: "quote_sent", loss: undefined }} />);
  finish(answer);
  await screen.findByText(/This event changed/);
  expect(request).not.toHaveBeenCalled();
  expect(onPending).toHaveBeenLastCalledWith(false);
  check.mockRestore();
});

it("refreshes invalid staff choices without losing the next step and submits a new request", async () => {
  const replacement = { ...second, id: crypto.randomUUID(), display_name: "Yasmin" };
  vi.mocked(listActiveStaff).mockResolvedValueOnce([staff, second]).mockResolvedValue([staff, replacement]);
  request
    .mockResolvedValueOnce(Response.json({ kind: "invalid" }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ id: "saved", replayed: false }));
  await open();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByRole("option", { name: "Tejas (you)" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Who should we contact?"), { target: { value: planner } });
  fireEvent.change(screen.getByLabelText("Note · Optional"), { target: { value: "Discuss menu" } });
  date();
  fireEvent.click(button());
  await screen.findByRole("option", { name: "Choose an assignee" });
  expect(screen.getByText(/Check the active owner/)).toBeTruthy();
  expect(listActiveStaff).toHaveBeenCalledTimes(2);
  const owner = screen.getByLabelText("Event owner") as HTMLSelectElement;
  const assignee = screen.getByLabelText("Who will follow up?") as HTMLSelectElement;
  expect(owner.selectedOptions[0].textContent).toBe("Choose an owner");
  expect(assignee.selectedOptions[0].textContent).toBe("Choose an assignee");
  expect(screen.getByDisplayValue("2027-01-01")).toBeTruthy();
  expect(screen.getByDisplayValue("Discuss menu")).toBeTruthy();
  expect((screen.getByLabelText("Who should we contact?") as HTMLSelectElement).value).toBe(planner);
  fireEvent.change(owner, { target: { value: replacement.id } });
  expect(button().disabled).toBe(true);
  fireEvent.change(assignee, { target: { value: staff.id } });
  fireEvent.click(button());
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("saved"));
  const original = parseReopen(JSON.parse(request.mock.calls[0][1].body));
  const corrected = parseReopen(JSON.parse(request.mock.calls[1][1].body));
  expect(corrected.request_id).not.toBe(original.request_id);
  expect(corrected).toMatchObject({
    owner_staff_id: replacement.id,
    item: { assignee_staff_id: staff.id, recipient_contact_id: planner, note: "Discuss menu" },
  });
});

it("ignores a second tap after immediate failure and allows an intentional keyboard retry", async () => {
  const user = userEvent.setup();
  request.mockRejectedValueOnce(Error()).mockResolvedValueOnce(Response.json({ id: "saved", replayed: true }));
  await open();
  date();
  await user.dblClick(button());
  expect(request).toHaveBeenCalledOnce();
  button("Retry reopening").focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("replayed"));
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1][1].body).toBe(request.mock.calls[0][1].body);
});

it("retains an uncertain request after a newer open record arrives", async () => {
  const post = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(post.promise).mockResolvedValueOnce(Response.json({ id: "saved", replayed: true }));
  const view = render(<ReopenSheet {...props} />);
  await screen.findByLabelText("Event owner");
  date();
  fireEvent.click(button());
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  view.rerender(
    <ReopenSheet {...props} event={{ ...event, revision: 10, stage: "quote_sent", loss: undefined }} />,
  );
  const dialog = screen.getByRole("dialog");
  fireEvent.click(dialog);
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  expect(button("Close").disabled).toBe(true);
  expect(button("Cancel").disabled).toBe(true);
  expect(onDismiss).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
  post.reject(Error("offline"));
  await screen.findByText(/Couldn’t confirm/);
  fireEvent.click(button("Retry reopening"));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("replayed"));
  expect(request.mock.calls[1][1].body).toBe(request.mock.calls[0][1].body);
});

it.each(["Close", "Escape", "backdrop", "Refresh event"])("refreshes an uncertain save on %s", async (via) => {
  request.mockRejectedValueOnce(Error("offline"));
  await open();
  date();
  fireEvent.click(button());
  await screen.findByText(/Couldn’t confirm/);
  const dialog = screen.getByRole("dialog");
  if (via === "Escape") fireEvent(dialog, new Event("cancel", { cancelable: true }));
  else if (via === "backdrop") fireEvent.click(dialog);
  else fireEvent.click(button(via));
  expect(onChanged).toHaveBeenCalledWith("refresh");
  expect(onDismiss).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
});
