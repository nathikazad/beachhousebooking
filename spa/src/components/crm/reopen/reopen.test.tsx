// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
vi.mock("../../../utils/lib/crm/reads", () => ({ listActiveStaff: vi.fn() }));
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
  contacts: [
    { id: customer, is_primary: true, person: { full_name: "Asha", phone_e164: "+919876543210" } },
    { id: planner, is_primary: false, person: { full_name: "Planner", phone_e164: "+919876543211" } },
  ],
} as EventRecord;
const request = vi.fn();
const onChanged = vi.fn(),
  onDismiss = vi.fn(),
  onPending = vi.fn();
const button = (name = "Reopen inquiry") => screen.getByRole("button", { name }) as HTMLButtonElement;
const date = () =>
  fireEvent.change(screen.getByLabelText("Reminder date"), { target: { value: "2027-01-01" } });
async function open(quoted = true) {
  render(
    <ReopenSheet
      {...{ onChanged, onDismiss, onPending }}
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
it.each([403, 409])("refreshes instead of writing again after %s", async (status) => {
  request.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status }));
  await open();
  date();
  fireEvent.click(button());
  await screen.findByRole("alert");
  if (status === 403) expect(session.recheck).toHaveBeenCalledOnce();
  fireEvent.click(button("Refresh event"));
  expect(onChanged).toHaveBeenCalledWith("refresh");
  expect(request).toHaveBeenCalledOnce();
});
it("keeps the reviewed revision across a refresh and blocks a second submission", async () => {
  let resolve!: (response: Response) => void;
  request.mockReturnValueOnce(
    new Promise<Response>((done) => {
      resolve = done;
    }),
  );
  const props = { event, onDismiss, onChanged, onPending };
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
  render(<ReopenSheet {...{ event, onDismiss, onChanged, onPending }} />);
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
  const props = { event, onDismiss, onChanged, onPending };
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
  const props = { event, onDismiss, onChanged, onPending };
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
