// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
const event = {
  id: crypto.randomUUID(),
  revision: 9,
  stage: "lost",
  contacts: [{ id: customer, is_primary: true, person: { full_name: "Asha", phone_e164: "+919876543210" } }],
} as EventRecord;
const loss = {
  id: crypto.randomUUID(),
  previous_stage: "quote_sent" as const,
  owner_staff_id: second.id,
  amount_paise: 0,
  gst: null,
};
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
      {...{ event, onChanged, onDismiss, onPending }}
      loss={quoted ? loss : { ...loss, amount_paise: null, previous_stage: "new_inquiry" }}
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
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith(true));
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
  expect(onChanged).toHaveBeenCalledWith(false);
  expect(request).toHaveBeenCalledOnce();
});
it("keeps the reviewed revision across a refresh and blocks a second submission", async () => {
  let resolve!: (response: Response) => void;
  request.mockReturnValueOnce(
    new Promise<Response>((done) => {
      resolve = done;
    }),
  );
  const props = { event, loss, onDismiss, onChanged, onPending };
  const view = render(<ReopenSheet {...props} />);
  await screen.findByLabelText("Event owner");
  date();
  const form = button().closest("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(request).toHaveBeenCalledOnce());
  view.rerender(
    <ReopenSheet {...props} event={{ ...event, revision: 10 }} loss={{ ...loss, id: crypto.randomUUID() }} />,
  );
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({ loss_id: loss.id, revision: 9 });
  resolve(Response.json({ kind: "stale" }, { status: 409 }));
  await screen.findByRole("alert");
  expect(onChanged).not.toHaveBeenCalled();
});
it("retries a staff lookup without sending a command", async () => {
  vi.mocked(listActiveStaff).mockRejectedValueOnce(new Error());
  render(<ReopenSheet {...{ event, loss, onDismiss, onChanged, onPending }} />);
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
  const props = { event, loss, onDismiss, onChanged, onPending };
  const view = render(<ReopenSheet {...props} />);
  await screen.findByLabelText("Event owner");
  date();
  fireEvent.click(button());
  expect(check).toHaveBeenCalledOnce();
  view.rerender(<ReopenSheet {...props} event={{ ...event, revision: 10, stage: "quote_sent" }} />);
  finish(answer);
  await screen.findByText(/This event changed/);
  expect(request).not.toHaveBeenCalled();
  expect(onPending).toHaveBeenLastCalledWith(false);
  check.mockRestore();
});
