// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { stubDialog } from "../ui/stubDialog";
import { CrmRoot } from "../ui";
import { getEvent, listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { india, listToday, type Reminder } from "../../../utils/lib/crm/today";
import { TodayList } from "./TodayList";
import { EventSteps } from "./EventSteps";
import type { Session } from "./model";

vi.mock("../../../utils/lib/crm/reads", () => ({ getEvent: vi.fn(), listActiveStaff: vi.fn() }));
vi.mock("../../../utils/lib/crm/today", async (original) => ({
  ...(await original<typeof import("../../../utils/lib/crm/today")>()),
  listToday: vi.fn(),
}));
const staff = { id: "rep", display_name: "Demo Rep", active: true, auth_user_id: "user" };
const session: Session = {
  staff,
  client: {
    auth: { getSession: async () => ({ data: { session: { user: { id: "user" }, access_token: "test" } } }) },
  } as Session["client"],
  recheck: vi.fn(),
  listVersion: 0,
};
const now = new Date();
const created = { created_by: staff.id, created_at: now.toISOString() };
const work = {
  ...created,
  completed_by: null,
  closed_by_event: false,
  id: "call",
  event_id: "event",
  recipient_contact_id: "bride",
  assignee_staff_id: "rep",
  due_at: india(now).subtract(1, "day").hour(14).minute(0).format(),
  action: "call",
  note: "Confirm details",
  completed_at: null,
  assignee: { display_name: "Demo Rep" },
};
const functions = [
  {
    id: "f",
    event_id: "event",
    position: 1,
    start_time: null,
    end_time: null,
    guest_count: null,
    notes: null,
    name: "Wedding",
    event_date: "2027-02-10",
  },
];
const event: EventRecord = {
  ...created,
  updated_by: staff.id,
  updated_at: created.created_at,
  received_on: "2026-12-17",
  channel: "call",
  referral_source: null,
  form_number: null,
  bride_name: null,
  budget_paise: null,
  notes: null,
  request_id: "sample",
  request_hash: "sample",
  history: [],
  id: "event",
  revision: 2,
  stage: "new_inquiry",
  owner_staff_id: staff.id,
  owner: staff,
  functions,
  contacts: ["Bride", "Planner"].map((full_name, i) => ({
    id: full_name.toLowerCase(),
    is_primary: i === 0,
    event_id: "event",
    person_id: full_name,
    relationship: full_name,
    responsibilities: null,
    person: { ...created, id: full_name, full_name, phone_e164: "+919876543210" },
  })),
  follow_ups: [
    work,
    {
      ...work,
      id: "quote",
      assignee: { display_name: "Other rep" },
      action: "send_quote",
      recipient_contact_id: "planner",
      assignee_staff_id: "second",
    },
  ],
};
const row: Reminder = { ...work, recipient: event.contacts[0], event: { revision: 2, functions } };
const post = vi.fn();
const ok = () => new Response(JSON.stringify({ revision: 3 }));
beforeEach(() => {
  stubDialog();
  vi.stubGlobal("fetch", post);
  vi.mocked(listToday).mockResolvedValue([row]);
  vi.mocked(listActiveStaff).mockResolvedValue([
    staff,
    { ...staff, id: "second", display_name: "Other rep" },
  ]);
  vi.mocked(getEvent).mockResolvedValue(event);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
async function openToday() {
  render(
    <CrmRoot>
      <TodayList session={session} />
    </CrmRoot>,
  );
  const trigger = await screen.findByRole("button", { name: /Bride/ });
  trigger.focus();
  fireEvent.click(trigger);
  await screen.findByRole("radio", { name: "Tomorrow" });
  return trigger;
}
it("retains the overdue row and draft on timeout, replays the identical command and refreshes", async () => {
  post.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(ok());
  const trigger = await openToday();
  fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
  fireEvent.click(screen.getByText("Save changes"));
  await screen.findByText("Retry save");
  expect(trigger.isConnected).toBe(true);
  expect((screen.getByLabelText("Reminder date") as HTMLInputElement).value).toEqual(
    india(now).add(1, "day").format("YYYY-MM-DD"),
  );
  vi.mocked(listToday).mockResolvedValue([]);
  fireEvent.click(screen.getByText("Retry save"));
  await screen.findByText("You’re all caught up");
  expect(post.mock.calls[0][1].body).toEqual(post.mock.calls[1][1].body);
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    operation: "edit",
    work_id: "call",
    revision: 2,
    item: { recipient_contact_id: "bride" },
  });
});
it("discards unsaved changes and restores focus", async () => {
  const trigger = await openToday();
  fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(post).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);
  expect(((await screen.findByLabelText("Reminder date")) as HTMLInputElement).value).toBe(
    india(work.due_at).format("YYYY-MM-DD"),
  );
});
it("submits one completion while a sibling remains assigned to another rep", async () => {
  let release!: (r: Response) => void;
  post.mockReturnValue(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  await openToday();
  const done = screen.getByText("Mark complete");
  fireEvent.click(done);
  fireEvent.click(done);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    operation: "complete",
    work_id: "call",
    item: null,
  });
  release(ok());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
it("requires the last replacement and updates only the chosen contact and assignee", async () => {
  vi.mocked(getEvent).mockResolvedValue({ ...event, follow_ups: event.follow_ups.slice(0, 1) });
  post.mockResolvedValue(ok());
  await openToday();
  fireEvent.click(screen.getByText("Mark complete"));
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("combobox", { name: /Who should/ }), { target: { value: "planner" } });
  fireEvent.change(screen.getByRole("combobox", { name: /Who will/ }), { target: { value: "second" } });
  fireEvent.click(screen.getByRole("radio", { name: "Send quote" }));
  fireEvent.click(screen.getByText("Complete and schedule"));
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
  fireEvent.click(screen.getByText("Complete and schedule"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    operation: "complete",
    work_id: "call",
    item: { assignee_staff_id: "second", recipient_contact_id: "planner", action: "send_quote", note: "" },
  });
});
it("adds a separate step from event details and reloads once", async () => {
  const onChanged = vi.fn();
  post.mockResolvedValue(ok());
  render(
    <CrmRoot>
      <EventSteps event={event} session={session} onChanged={onChanged} />
    </CrmRoot>,
  );
  fireEvent.click(screen.getByText("Add follow-up"));
  const dialog = await screen.findByRole("dialog", { name: "Add follow-up" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add follow-up" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    operation: "add",
    item: { recipient_contact_id: "bride", assignee_staff_id: "rep" },
  });
});
it("distinguishes a failed read from an empty day", async () => {
  vi.mocked(listToday).mockRejectedValueOnce(new Error()).mockResolvedValue([]);
  render(
    <CrmRoot>
      <TodayList session={session} />
    </CrmRoot>,
  );
  await screen.findByRole("alert");
  expect(screen.queryByText("You’re all caught up")).toBeNull();
  fireEvent.click(screen.getByText("Try again"));
  await screen.findByText("You’re all caught up");
});

it("keeps the draft on stale revision and only discards it on explicit reload", async () => {
  post.mockResolvedValue(new Response(JSON.stringify({ kind: "stale" }), { status: 409 }));
  await openToday();
  fireEvent.change(screen.getByLabelText("Note · Optional"), { target: { value: "A new promise" } });
  fireEvent.click(screen.getByText("Save changes"));
  await screen.findByText("Discard edits and reload");
  expect(screen.getByDisplayValue("A new promise")).toBeTruthy();
  vi.mocked(getEvent).mockResolvedValue({ ...event, revision: 3 });
  fireEvent.click(screen.getByText("Discard edits and reload"));
  await screen.findByDisplayValue("Confirm details");
  expect(post).toHaveBeenCalledTimes(1);
});

it("clears a private draft on staff change and ignores the previous staff's late refresh", async () => {
  const view = render(
    <CrmRoot>
      <TodayList session={session} />
    </CrmRoot>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Bride/ }));
  await screen.findByDisplayValue("Confirm details");
  let release!: (rows: Reminder[]) => void;
  vi.mocked(listToday)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    )
    .mockResolvedValue([]);
  fireEvent(window, new Event("online"));
  view.rerender(
    <CrmRoot>
      <TodayList session={{ ...session, staff: { ...staff, id: "new" } }} />
    </CrmRoot>,
  );
  await screen.findByText("You’re all caught up");
  release([row]);
  await Promise.resolve();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("Bride")).toBeNull();
});

it("asks for a replacement if the server reports this is the last step", async () => {
  post.mockResolvedValue(new Response(JSON.stringify({ kind: "needs_follow_up" }), { status: 409 }));
  await openToday();
  fireEvent.click(screen.getByText("Mark complete"));
  const next = await screen.findByText("Complete and schedule");
  fireEvent.click(next);
  expect(post).toHaveBeenCalledTimes(1);
});

it("retries just the read after a saved edit when refresh fails", async () => {
  const onChanged = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(undefined);
  post.mockResolvedValue(ok());
  render(
    <CrmRoot>
      <EventSteps session={session} event={event} onChanged={onChanged} />
    </CrmRoot>,
  );
  fireEvent.click(screen.getByText("Add follow-up"));
  const dialog = await screen.findByRole("dialog", { name: "Add follow-up" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Add follow-up" }));
  fireEvent.click(await screen.findByText("Retry refresh"));
  await screen.findByText("Add follow-up");
  expect(onChanged).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenCalledTimes(1);
});
