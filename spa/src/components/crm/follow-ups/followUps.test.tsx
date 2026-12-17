// @vitest-environment jsdom
import React from "react";
import { listOwnerAppointments, type TodayAppointment } from "../../../utils/lib/crm/appointments";
vi.mock("../../../utils/lib/crm/appointments", () => ({ listOwnerAppointments: vi.fn(async () => []) }));
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stubDialog } from "../ui/stubDialog";
import { CrmRoot } from "../ui";
import { ModalVisibility } from "../ui/feedback";
import { getEvent, listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { parseFollowUpChange } from "../../../utils/lib/crm/contracts";
import { dayEnd, india, listToday, type Reminder } from "../../../utils/lib/crm/today";
import { TodayList } from "./TodayList";
import { rememberTodayVisit, takeTodayVisit } from "../events/returnPosition";
import { EventSteps } from "./EventSteps";
import type { Session } from "./model";

vi.mock("../../../utils/lib/crm/reads", () => ({ getEvent: vi.fn(), listActiveStaff: vi.fn() }));
vi.mock("../../../utils/lib/crm/today", async (original) => ({
  ...(await original<typeof import("../../../utils/lib/crm/today")>()),
  listToday: vi.fn(),
}));
const push = vi.fn();
vi.mock("next/router", () => ({ useRouter: () => ({ push }) }));
const eventId = crypto.randomUUID();
const brideId = crypto.randomUUID();
const plannerId = crypto.randomUUID();
const otherRepId = crypto.randomUUID();
const staff = {
  id: crypto.randomUUID(),
  display_name: "Demo Rep",
  active: true,
  auth_user_id: crypto.randomUUID(),
};
const session: Session = {
  staff,
  client: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: staff.auth_user_id }, access_token: "test" } },
      }),
    },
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
  linked_recipient_id: brideId,
  id: crypto.randomUUID(),
  event_id: eventId,
  recipient_contact_id: brideId,
  assignee_staff_id: staff.id,
  due_at: india(now).subtract(1, "day").hour(14).minute(0).second(42).millisecond(123).toISOString(),
  action: "call",
  note: "Confirm details",
  completed_at: null,
  assignee: { display_name: "Demo Rep" },
};
const functions = [
  {
    id: crypto.randomUUID(),
    event_id: eventId,
    position: 1,
    start_time: null,
    end_time: null,
    guest_count: null,
    notes: null,
    choices: null,
    stays: [],
    name: "Wedding",
    event_date: "2027-02-10",
  },
];
const event: EventRecord = {
  packages: [],
  current_quote_version_id: null,
  ...created,
  updated_by: staff.id,
  updated_at: created.created_at,
  received_on: "2026-12-17",
  channel: "call",
  referral_source: null,
  form_number: null,
  bride_name: null,
  budget_paise: null,
  estimate_paise: null,
  next_promise: null,
  notes: null,
  request_id: crypto.randomUUID(),
  request_hash: "sample",
  id: eventId,
  revision: 2,
  stage: "new_inquiry",
  owner_staff_id: staff.id,
  owner: staff,
  functions,
  contacts: ["Bride", "Planner"].map((full_name, i) => {
    const personId = crypto.randomUUID();
    return {
      id: i === 0 ? brideId : plannerId,
      is_primary: i === 0,
      event_id: eventId,
      person_id: personId,
      relationship: full_name,
      responsibilities: null,
      person: { ...created, id: personId, full_name, phone_e164: i ? "+919876543211" : "+919876543210" },
    };
  }),
  follow_ups: [
    work,
    {
      ...work,
      id: crypto.randomUUID(),
      assignee: { display_name: "Other rep" },
      action: "send_quote",
      recipient_contact_id: plannerId,
      linked_recipient_id: plannerId,
      assignee_staff_id: otherRepId,
    },
  ],
};
const row: Reminder = { ...work, recipient: event.contacts[0], event: { revision: 2, functions } };
function appointment(scheduled_at: string): TodayAppointment {
  return {
    id: "appointment",
    event_id: "event",
    scheduled_at,
    note: "Meet at the gate",
    event: { contacts: [event.contacts[0]], functions: row.event.functions },
  };
}
const post = vi.fn();
function postedChange(index = 0) {
  return parseFollowUpChange(JSON.parse(post.mock.calls[index][1].body));
}
const ok = () => new Response(JSON.stringify({ revision: 3 }));
beforeEach(() => {
  stubDialog();
  vi.stubGlobal("fetch", post);
  vi.mocked(listToday).mockResolvedValue([row]);
  vi.mocked(listActiveStaff).mockResolvedValue([
    staff,
    { ...staff, id: otherRepId, display_name: "Other rep" },
  ]);
  vi.mocked(getEvent).mockResolvedValue(event);
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  takeTodayVisit(staff.id);
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
async function selectToday() {
  render(
    <CrmRoot>
      <TodayList session={session} />
    </CrmRoot>,
  );
  const trigger = await screen.findByRole("button", { name: /Bride/ });
  expect(screen.queryByText("You’re all caught up")).toBeNull();
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}
async function openToday() {
  const trigger = await selectToday();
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
  expect(postedChange()).toMatchObject({
    operation: "edit",
    work_id: work.id,
    revision: 2,
    item: { recipient_contact_id: brideId },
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
it.each(["Today", "details"])("focuses the last-step requirement once in the same sheet from %s", async (source) => {
  const user = userEvent.setup();
  const single = { ...event, follow_ups: [work] };
  vi.mocked(getEvent).mockResolvedValue(single);
  render(source === "Today"
    ? <TodayList session={session} />
    : <EventSteps event={single} session={session} onChanged={vi.fn()} />);
  const trigger = await screen.findByRole("button", { name: /Bride/ });
  // A tap can open the editor without focusing its trigger.
  fireEvent.click(trigger);
  const sheet = screen.getByRole("dialog", { name: "Follow-up" });
  const complete = await within(sheet).findByRole("button", { name: "Mark complete" });
  sheet.scrollTop = 400;
  if (source === "details") {
    complete.focus();
    await user.keyboard("{Enter}");
  } else {
    fireEvent.click(complete);
  }

  expect(screen.getByRole("dialog", { name: "Plan the next follow-up" })).toBe(sheet);
  expect(document.activeElement).toBe(within(sheet).getByText(/This is the last open step/));
  expect(document.activeElement?.hasAttribute("data-sheet-instruction")).toBe(true);
  expect(sheet.scrollTop).toBe(0);
  expect(within(sheet).getByText("Complete and schedule")).toHaveProperty("disabled", true);
  expect(screen.getByLabelText("Reminder date")).toHaveProperty("value", "");
  await user.tab();
  expect(document.activeElement).toBe(source === "Today"
    ? within(sheet).getByRole("link", { name: "Open event" })
    : within(sheet).getByRole("combobox", { name: "Who should we contact?" }));
  const note = within(sheet).getByLabelText("Note · Optional");
  await user.type(note, "New plan");
  expect(document.activeElement).toBe(note);
  await user.click(within(sheet).getByRole("button", { name: "Close" }));
  expect(document.activeElement).toBe(trigger);
  expect(post).not.toHaveBeenCalled();
  await user.click(trigger);
  await screen.findByDisplayValue(work.note);
});

it("returns focus to the remaining Today reminder when a completed row disappears", async () => {
  const sibling = { ...row, id: crypto.randomUUID(), note: "Second reminder" };
  vi.mocked(listToday).mockResolvedValueOnce([row, sibling]).mockResolvedValue([sibling]);
  vi.mocked(getEvent).mockResolvedValue({ ...event, follow_ups: [work, { ...work, id: sibling.id }] });
  post.mockResolvedValue(ok());
  render(<TodayList session={session} />);
  await userEvent.click(await screen.findByRole("button", { name: /Confirm details/ }));
  await userEvent.click(await screen.findByText("Mark complete"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /Second reminder/ }));
  expect(postedChange()).toMatchObject({ operation: "complete", work_id: work.id, item: null });
});

it.each(["next", "previous"])("returns to the %s reminder when Today refreshes before a retry", async (which) => {
  const sibling = (note: string) => ({ ...row, id: crypto.randomUUID(), note });
  const before = [sibling("First reminder"), sibling("Previous reminder")];
  const after = which === "next" ? [sibling("Next reminder")] : [];
  vi.mocked(listToday)
    .mockResolvedValueOnce([...before, row, ...after])
    .mockResolvedValue([sibling("New earlier reminder"), ...before, ...after]);
  post.mockRejectedValueOnce(new TypeError("Lost response")).mockResolvedValueOnce(ok());
  render(<TodayList session={session} />);
  const trigger = await screen.findByRole("button", { name: /Confirm details/ });
  await userEvent.click(trigger);
  await userEvent.click(await screen.findByText("Mark complete"));
  const retry = await screen.findByText("Retry save");
  fireEvent(window, new Event("online"));
  await waitFor(() => expect(trigger.isConnected).toBe(false));
  await userEvent.click(retry);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const name = which === "next" ? /Next reminder/ : /Previous reminder/;
  expect(document.activeElement).toBe(screen.getByRole("button", { name }));
  expect(postedChange(1)).toEqual(postedChange());
});

it.each([false, true])("waits for enabled detail rows after completion (user moved focus: %s)", async (moveFocus) => {
  post.mockResolvedValue(ok());
  function Page({ refreshed = false }: { refreshed?: boolean }) {
    const [loading, setLoading] = React.useState(false);
    return (
      <>
        <button>Other action</button>
        <EventSteps
          event={refreshed ? { ...event, revision: 3, follow_ups: [work] } : event}
          session={session}
          disabled={loading && !refreshed}
          onChanged={() => setLoading(true)}
        />
      </>
    );
  }
  const view = render(<Page />);
  await userEvent.click(screen.getByRole("button", { name: /Send quote.*Planner/ }));
  await userEvent.click(await screen.findByText("Mark complete"));
  const remaining = screen.getByRole("button", { name: /Call.*Bride/ });
  await waitFor(() => expect(remaining).toHaveProperty("disabled", true));
  const other = screen.getByRole("button", { name: "Other action" });
  if (moveFocus) other.focus();
  view.rerender(<Page refreshed />);
  expect(document.activeElement).toBe(moveFocus ? other : remaining);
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
  expect(openEvent()).toBe(false);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(postedChange()).toMatchObject({
    operation: "complete",
    work_id: work.id,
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
  fireEvent.change(screen.getByRole("combobox", { name: /Who should/ }), { target: { value: plannerId } });
  expect(screen.getByRole("link", { name: /Call Planner/ }).getAttribute("href")).toBe("tel:+919876543211");
  fireEvent.change(screen.getByRole("combobox", { name: /Who will/ }), { target: { value: otherRepId } });
  fireEvent.click(screen.getByRole("radio", { name: "Send quote" }));
  fireEvent.click(screen.getByText("Complete and schedule"));
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
  vi.mocked(listToday).mockResolvedValue([]);
  fireEvent.click(screen.getByText("Complete and schedule"));
  await screen.findByText("You’re all caught up");
  expect(document.activeElement).toBe(screen.getByText(india(now).format("dddd, D MMMM")));
  expect(post).toHaveBeenCalledOnce();
  expect(postedChange()).toMatchObject({
    operation: "complete",
    work_id: work.id,
    item: {
      assignee_staff_id: otherRepId,
      recipient_contact_id: plannerId,
      action: "send_quote",
      note: null,
    },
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
  fireEvent.click(await within(dialog).findByRole("button", { name: "Add follow-up" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  expect(postedChange()).toMatchObject({
    operation: "add",
    item: { recipient_contact_id: brideId, assignee_staff_id: staff.id },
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
  screen.getByText("You have no follow-ups or site visits due today.");
  await userEvent.click(screen.getByRole("button", { name: "View events" }));
  expect(push).toHaveBeenCalledWith("/crm/events");
});

it.each(["reminders", "appointments"])(
  "clears both lists and checks access when %s are denied and the other read is offline",
  async (denied) => {
    vi.mocked(listOwnerAppointments).mockResolvedValueOnce([appointment(new Date().toISOString())]);
    render(<TodayList session={session} />);
    await screen.findByRole("link", { name: /Scheduled visit/ });
    expect(screen.getByRole("button", { name: /Bride/ })).toBeTruthy();

    const offline = new TypeError("offline");
    vi.mocked(listToday).mockRejectedValueOnce(denied === "reminders" ? { code: "42501" } : offline);
    vi.mocked(listOwnerAppointments).mockRejectedValueOnce(
      denied === "appointments" ? { code: "PGRST301" } : offline,
    );
    fireEvent(window, new Event("online"));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: /Bride/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Scheduled visit/ })).toBeNull();
    expect(session.recheck).toHaveBeenCalledOnce();
  },
);

it("keeps reminders usable when appointments fail and shows visits after retry", async () => {
  vi.mocked(listOwnerAppointments)
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce([appointment(new Date().toISOString())]);
  render(<TodayList session={session} />);
  await screen.findByRole("alert");
  const reminder = screen.getByRole("button", { name: /Bride/ });
  expect((reminder as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByText("You’re all caught up")).toBeNull();
  expect(session.recheck).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("link", { name: /Scheduled visit/ });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(reminder.isConnected).toBe(true);
});

it("keeps focus on a reminder when a visit changes the Today heading", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-17T09:00:00+05:30"));
  vi.mocked(listToday).mockResolvedValue([{ ...row, due_at: "2026-12-17T12:00:00+05:30" }]);
  await act(async () => {
    render(<TodayList session={session} />);
  });
  expect(screen.getByText("Follow up today")).toBeTruthy();
  const reminder = screen.getByRole("button", { name: /Bride/ });
  reminder.focus();
  vi.mocked(listOwnerAppointments).mockResolvedValueOnce([appointment("2026-12-17T10:00:00+05:30")]);
  await act(async () => {
    fireEvent(window, new Event("online"));
  });
  expect(screen.getByText("Visits and follow-ups")).toBeTruthy();
  expect(document.activeElement).toBe(reminder);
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
      <TodayList session={{ ...session, staff: { ...staff, id: crypto.randomUUID() } }} />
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
  expect(document.activeElement).toBe(screen.getByText(/This is the last open step/));
  fireEvent.click(next);
  expect(post).toHaveBeenCalledTimes(1);
});

it("reveals a replacement requested during a staff check only when its sheet returns", async () => {
  let finish!: (response: Response) => void;
  post.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const page = (visible: boolean) => (
    <ModalVisibility.Provider value={visible}>
      <EventSteps session={session} event={event} onChanged={vi.fn()} />
    </ModalVisibility.Provider>
  );
  const view = render(page(true));
  await userEvent.click(screen.getByRole("button", { name: /Call.*Bride/ }));
  await userEvent.click(await screen.findByText("Mark complete"));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  view.rerender(page(false));
  finish(Response.json({ kind: "needs_follow_up" }, { status: 409 }));
  const instruction = await screen.findByText(/This is the last open step/);
  expect(document.activeElement).not.toBe(instruction);
  view.rerender(page(true));
  expect(document.activeElement).toBe(instruction);
  const note = screen.getByLabelText("Note · Optional");
  await userEvent.type(note, "Keep this draft");
  view.rerender(page(false));
  view.rerender(page(true));
  expect(document.activeElement).toBe(note);
  expect(note).toHaveProperty("value", "Keep this draft");
});

it("hands a confirmed write to the event page for a single refresh", async () => {
  const onChanged = vi.fn();
  post.mockResolvedValue(ok());
  render(
    <CrmRoot>
      <EventSteps session={session} event={event} onChanged={onChanged} />
    </CrmRoot>,
  );
  fireEvent.click(screen.getByText("Add follow-up"));
  const dialog = await screen.findByRole("dialog", { name: "Add follow-up" });
  fireEvent.click(await within(dialog).findByRole("button", { name: "Add follow-up" }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith(true));
  expect(onChanged).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledTimes(1);
});

it("keeps the same dialog through loading, editing and reloading a stale draft", async () => {
  let release!: (value: EventRecord) => void;
  vi.mocked(getEvent).mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  post.mockResolvedValue(Response.json({ kind: "stale" }, { status: 409 }));
  const trigger = await selectToday();
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("status").textContent).toMatch(/Loading/);
  release(event);
  const note = await screen.findByLabelText("Note · Optional");
  expect(screen.getByRole("dialog")).toBe(dialog);
  fireEvent.change(note, { target: { value: "A new promise" } });
  fireEvent.click(screen.getByText("Save changes"));
  await screen.findByText("Discard edits and reload");
  expect(screen.getByDisplayValue("A new promise")).toBeTruthy();
  vi.mocked(getEvent).mockResolvedValue({ ...event, revision: 3 });
  fireEvent.click(screen.getByText("Discard edits and reload"));
  await screen.findByDisplayValue("Confirm details");
  expect(screen.getByRole("dialog")).toBe(dialog);
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(document.activeElement).toBe(trigger);
});

it.each([
  { reason: "closed", latest: { ...event, stage: "lost" } },
  { reason: "completed", latest: { ...event, follow_ups: [{ ...work, completed_at: created.created_at }] } },
  { reason: "missing step", latest: { ...event, follow_ups: [] } },
  { reason: "missing event", latest: null },
])("offers to refresh event details when the step is unavailable ($reason)", async ({ latest }) => {
  const onChanged = vi.fn();
  vi.mocked(getEvent).mockResolvedValue(latest);
  render(
    <CrmRoot>
      <EventSteps session={session} event={event} onChanged={onChanged} />
    </CrmRoot>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Call.*Bride.*Confirm details/ }));
  const refresh = await screen.findByRole("button", { name: "Refresh event" });
  if (!latest) expect(session.recheck).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Try again")).toBeNull();
  fireEvent.click(refresh);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(onChanged).toHaveBeenCalledTimes(1);
  expect(onChanged).toHaveBeenCalledWith(false);
  expect(getEvent).toHaveBeenCalledTimes(1);
  expect(post).not.toHaveBeenCalled();
});

it("rejects a reassigned Today selection even when its revision still matches", async () => {
  vi.mocked(getEvent).mockResolvedValue({
    ...event,
    follow_ups: [{ ...work, assignee_staff_id: otherRepId }],
  });
  await selectToday();
  await screen.findByText("Refresh Today");
  expect(screen.queryByText("Save changes")).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it.each([
  { reason: "reassigned", moved: { ...work, assignee_staff_id: otherRepId } },
  { reason: "due at midnight tomorrow", moved: { ...work, due_at: new Date(dayEnd(now)).toISOString() } },
])("refreshes Today if a step is $reason when a read is retried", async ({ moved }) => {
  vi.mocked(getEvent)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue({ ...event, follow_ups: [moved] });
  await selectToday();
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  const refresh = await screen.findByRole("button", { name: "Refresh Today" });
  expect(screen.queryByText("Save changes")).toBeNull();
  vi.mocked(listToday).mockResolvedValue([]);
  fireEvent.click(refresh);
  await screen.findByText("You’re all caught up");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(getEvent).toHaveBeenCalledTimes(2);
  expect(post).not.toHaveBeenCalled();
});

it("keeps a stale edit until discard, then checks whether the step is still mine", async () => {
  post.mockResolvedValue(Response.json({ kind: "stale" }, { status: 409 }));
  await openToday();
  fireEvent.change(screen.getByLabelText("Note · Optional"), { target: { value: "My draft" } });
  fireEvent.click(screen.getByText("Save changes"));
  const discard = await screen.findByText("Discard edits and reload");
  expect(screen.getByDisplayValue("My draft")).toBeTruthy();
  await screen.findByText(/Currently assigned to Demo Rep/);
  expect(getEvent).toHaveBeenCalledTimes(2);
  vi.mocked(getEvent).mockResolvedValue({
    ...event,
    revision: 3,
    follow_ups: [{ ...work, assignee_staff_id: otherRepId }],
  });
  fireEvent.click(discard);
  await screen.findByText("Refresh Today");
  expect(screen.queryByText("Save changes")).toBeNull();
  expect(post).toHaveBeenCalledTimes(1);
});

it("retries the same assignee-only edit after a 503 without losing the original due instant", async () => {
  post
    .mockResolvedValueOnce(Response.json({ kind: "unavailable" }, { status: 503 }))
    .mockResolvedValueOnce(ok());
  await openToday();
  fireEvent.change(screen.getByRole("combobox", { name: /Who will/ }), { target: { value: otherRepId } });
  fireEvent.click(screen.getByText("Save changes"));
  const retry = await screen.findByText("Retry save");
  const change = postedChange();
  expect(change).toMatchObject({
    event_id: event.id,
    revision: event.revision,
    operation: "edit",
    work_id: work.id,
    item: {
      assignee_staff_id: otherRepId,
      recipient_contact_id: brideId,
      due_at: work.due_at,
      action: work.action,
      note: work.note,
    },
  });
  vi.mocked(listToday).mockResolvedValue([]);
  fireEvent.click(retry);
  await screen.findByText("You’re all caught up");
  expect(post).toHaveBeenCalledTimes(2);
  expect(postedChange(1)).toEqual(change);
  expect(post.mock.calls[1][1].body).toBe(post.mock.calls[0][1].body);
});

// Observe the link after React handles the click, then suppress jsdom's default navigation.
function openEvent(options: MouseEventInit = {}) {
  const link = screen.getByRole("link", { name: "Open event" });
  let allowed = false;
  document.addEventListener(
    "click",
    (e) => {
      allowed = !e.defaultPrevented;
      e.preventDefault();
    },
    { once: true },
  );
  fireEvent.click(link, options);
  return allowed;
}

it("keeps edits on modified clicks and asks before leaving through Open event", async () => {
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm", confirm);
  await openToday();
  fireEvent.change(screen.getByLabelText("Note · Optional"), { target: { value: "My draft" } });
  expect(openEvent({ metaKey: true })).toBe(true);
  expect(openEvent({ ctrlKey: true })).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("My draft")).toBeTruthy();
  expect(openEvent()).toBe(false);
  expect(screen.getByDisplayValue("My draft")).toBeTruthy();
  expect(openEvent()).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("asks before leaving a replacement even if its fields match the original step", async () => {
  const confirm = vi.fn().mockReturnValue(false);
  vi.stubGlobal("confirm", confirm);
  vi.mocked(getEvent).mockResolvedValue({ ...event, follow_ups: [work] });
  await openToday();
  fireEvent.click(screen.getByText("Mark complete"));
  fireEvent.change(screen.getByLabelText("Reminder date"), {
    target: { value: india(work.due_at).format("YYYY-MM-DD") },
  });
  fireEvent.change(screen.getByLabelText("Note · Optional"), { target: { value: work.note } });
  expect(openEvent()).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Complete and schedule")).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});

it("keeps visits and calls in time order and moves a passed visit without a new read", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-17T09:00:00+05:30"));
  vi.mocked(listToday).mockResolvedValue([
    { ...row, due_at: "2026-12-17T09:00:02+05:30", action: "visit", note: null },
    { ...row, id: crypto.randomUUID(), due_at: "2026-12-17T17:00:00+05:30", note: null },
  ]);
  await act(async () => {
    render(<TodayList session={session} />);
  });
  const buttons = screen.getAllByRole("button");
  expect(buttons[0].textContent).toContain("Visit");
  expect(buttons[1].textContent).toContain("Call");
  expect(screen.queryByText("Overdue")).toBeNull();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2001);
  });
  expect(screen.getByText("Overdue").closest("section")?.textContent).toContain("Visit");
  expect(listToday).toHaveBeenCalledOnce();
});

it("refetches at India midnight while Today stays open", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-17T18:29:59Z"));
  vi.mocked(listToday)
    .mockResolvedValueOnce([])
    .mockResolvedValue([{ ...row, due_at: "2026-12-17T18:31:00Z" }]);
  await act(async () => {
    render(<TodayList session={session} />);
  });
  expect(screen.getByText("You’re all caught up")).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(screen.getByText("Follow up today")).toBeTruthy();
  expect(listToday).toHaveBeenCalledTimes(2);
});

it("drops yesterday's visit and waits for new appointments at India midnight", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-17T18:29:59Z"));
  vi.mocked(listToday).mockResolvedValue([]);
  let release!: (rows: TodayAppointment[]) => void;
  vi.mocked(listOwnerAppointments)
    .mockResolvedValueOnce([appointment("2026-12-17T18:00:00Z")])
    .mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }),
    );
  await act(async () => {
    render(<TodayList session={session} />);
  });
  expect(screen.getByRole("link", { name: /Scheduled visit/ })).toBeTruthy();
  expect(screen.queryByText("You’re all caught up")).toBeNull();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(screen.queryByRole("link", { name: /Scheduled visit/ })).toBeNull();
  expect(screen.queryByText("You’re all caught up")).toBeNull();
  expect(screen.getByRole("status").textContent).toMatch(/Loading/);
  await act(async () => release([]));
  expect(screen.getByText("You’re all caught up")).toBeTruthy();
});

it("retains unrelated work when a confirmed move is followed by a failed read", async () => {
  const sibling = { ...row, id: crypto.randomUUID(), recipient: event.contacts[1] };
  vi.mocked(listToday).mockResolvedValueOnce([row, sibling]).mockRejectedValueOnce(Error("offline"));
  post.mockResolvedValueOnce(ok());
  await openToday();
  const other = screen.getByRole("button", { name: /Planner/ });
  fireEvent.click(screen.getByRole("radio", { name: "Tomorrow" }));
  fireEvent.click(screen.getByText("Save changes"));
  await screen.findByText(/Couldn’t refresh Today/);
  expect(screen.queryByRole("button", { name: /Bride/ })).toBeNull();
  expect(other.isConnected).toBe(true);
  expect(post).toHaveBeenCalledOnce();
});

it("shows the current task and reapplies only the edited fields after a conflict", async () => {
  const onChanged = vi.fn();
  render(<CrmRoot><EventSteps session={session} event={event} onChanged={onChanged} /></CrmRoot>);
  fireEvent.click(screen.getByRole("button", { name: /Call.*Bride/ }));
  fireEvent.change(await screen.findByLabelText("Who will follow up?"), {target:{value:otherRepId}});
  fireEvent.change(screen.getByLabelText("Note · Optional"), {target:{value:"Bring a map"}});
  post.mockResolvedValueOnce(Response.json({kind:"stale"},{status:409})).mockResolvedValueOnce(ok());
  const latest = {...work,recipient_contact_id:plannerId,action:"visit",due_at:"2027-02-02T13:00:20.123Z", note:"Their note"};
  vi.mocked(getEvent).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({...event,revision:4,follow_ups:[latest]});
  fireEvent.click(screen.getByText("Save changes"));
  fireEvent.click(await screen.findByText("Check again"));
  await screen.findByText(/Currently assigned to Demo Rep.*Visit.*Planner.*Their note/);
  expect(screen.getByDisplayValue("Bring a map")).toBeTruthy();
  fireEvent.click(screen.getByText("Review my edits"));
  expect(post).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("Save changes"));
  await waitFor(()=>expect(onChanged).toHaveBeenCalledWith(true));
  expect(postedChange(1)).toMatchObject({ revision:4, work_id:work.id,
    item:{assignee_staff_id:otherRepId,recipient_contact_id:plannerId,action:"visit",due_at:latest.due_at,note:"Bring a map"}});
  expect(postedChange(1).request_id).not.toBe(postedChange().request_id);
});

it("links each Today visit to its own appointment and keeps Visit reminders separate", async () => {
  const start = india(new Date()).startOf("day");
  const morning = appointment(start.clone().hour(11).minute(17).toISOString());
  const evening = {
    ...appointment(start.clone().hour(17).minute(23).toISOString()),
    id: crypto.randomUUID(),
    note: "Meet the planner",
  };
  vi.mocked(listToday).mockResolvedValueOnce([{ ...row, action: "visit" }]);
  vi.mocked(listOwnerAppointments).mockResolvedValueOnce([evening, morning]);
  render(
    <CrmRoot>
      <TodayList session={session} />
    </CrmRoot>,
  );
  const plans = await screen.findAllByRole("link", { name: /Scheduled visit/ });
  expect(plans.map((plan) => plan.getAttribute("href"))).toEqual([
    "/crm/event?id=event&from=today&appointment=" + morning.id,
    "/crm/event?id=event&from=today&appointment=" + evening.id,
  ]);
  expect(plans[0].textContent).toMatch(/11:17 am.*Meet at the gate/);
  expect(plans[1].textContent).toMatch(/5:23 pm.*Meet the planner/);
  await userEvent.click(screen.getByRole("button", { name: /Visit reminder/ }));
  const editor = within(await screen.findByRole("dialog"));
  expect((await editor.findByRole("link", { name: "Open event" })).getAttribute("href"))
    .toBe("/crm/event?id=" + eventId + "&from=today");
  expect(post).not.toHaveBeenCalled();
  expect(screen.queryByText(/caught up/)).toBeNull();
});

it("restores the exact visit once after a failed Today read, even when rows move", async () => {
  // Keep both rows in one section while exercising a reorder. At exactly
  // "now" the due timer can move them to Overdue during the click.
  const morning = appointment(india(new Date()).startOf("day").toISOString());
  const evening = { ...morning, id: crypto.randomUUID(), note: "Private plan" };
  vi.mocked(listOwnerAppointments)
    .mockResolvedValueOnce([morning, evening])
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue([evening, morning]);
  const scroll = React.createRef<HTMLDivElement>();
  const list = <div ref={scroll}><TodayList session={session} scroll={scroll} /></div>;
  const view = render(list);
  const row = await screen.findByRole("link", { name: /Private plan/ });
  row.addEventListener("click", (event) => event.preventDefault());
  fireEvent.click(row, { ctrlKey: true });
  expect(takeTodayVisit(staff.id)).toBeUndefined();
  fireEvent.click(row);
  const saved = sessionStorage.getItem("crm-today-position");
  expect(saved).toContain(evening.id);
  expect(saved).not.toMatch(/Private plan|Bride|Wedding/);
  view.rerender(<div>Event</div>);
  view.rerender(list);
  await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
  const restored = await screen.findByRole("link", { name: /Private plan/ });
  expect(document.activeElement).toBe(restored);
  expect(takeTodayVisit(staff.id)).toBeUndefined();
  const other = screen.getByRole("link", { name: /Meet at the gate/ });
  other.focus();
  await act(async () => { window.dispatchEvent(new Event("online")); });
  expect(document.activeElement).toBe(other);
});

it("keeps the exact row focused when a stored Today offset is invalid", async () => {
  const plan = appointment(india(new Date()).startOf("day").toISOString());
  vi.mocked(listOwnerAppointments).mockResolvedValueOnce([plan]);
  sessionStorage.setItem("crm-today-position", JSON.stringify({
    staffId: staff.id,
    eventId: plan.event_id,
    appointmentId: plan.id,
    entry: history.state?.key,
    offset: "invalid",
  }));
  const scroll = React.createRef<HTMLDivElement>();
  render(<div ref={scroll}><TodayList session={session} scroll={scroll} /></div>);
  scroll.current!.scrollTop = 81;
  const link = await screen.findByRole("link");
  await waitFor(() => expect(document.activeElement).toBe(link));
  expect(scroll.current!.scrollTop).toBe(81);
});

it("uses the date instead of a sibling when a visit no longer belongs to this rep", async () => {
  const plan = appointment(india(new Date()).startOf("day").toISOString());
  vi.mocked(listOwnerAppointments).mockResolvedValueOnce([plan]);
  rememberTodayVisit({ staffId: staff.id, eventId: plan.event_id, appointmentId: "gone", offset: 100 });
  const scroll = React.createRef<HTMLDivElement>();
  render(<div ref={scroll}><TodayList session={session} scroll={scroll} /></div>);
  await screen.findByRole("link", { name: /Meet at the gate/ });
  expect(document.activeElement).toBe(screen.getByText(india(new Date()).format("dddd, D MMMM")));
});

it("captures the current Today position again on browser Forward", async () => {
  const previous = { state: history.state, url: location.href };
  try {
    history.replaceState({ key: "day" }, "", "/crm");
    vi.stubGlobal("navigation", { currentEntry: { key: "day-browser", index: 0 }, entries: () => [] });
    const plan = appointment(india(new Date()).startOf("day").toISOString());
    vi.mocked(listOwnerAppointments).mockResolvedValue([plan]);
    const scroll = React.createRef<HTMLDivElement>();
    const list = <div ref={scroll}><TodayList session={session} scroll={scroll} /></div>;
    const view = render(list);
    const link = await screen.findByRole("link");
    history.replaceState({ key: "detail" }, "", link.getAttribute("href")!);
    window.dispatchEvent(new PopStateEvent("popstate"));
    view.rerender(<div>Event</div>);
    history.replaceState({ key: "day" }, "", "/crm");
    view.rerender(list);
    const restored = await screen.findByRole("link");
    await waitFor(() => expect(document.activeElement).toBe(restored));
  } finally {
    history.replaceState(previous.state, "", previous.url);
  }
});

it("recovers a denied edit only after verification and hides the old number until review", async () => {
  let verify!: (valid: boolean) => void;
  vi.mocked(session.recheck).mockReturnValueOnce(new Promise<boolean>((resolve) => (verify = resolve)));
  post.mockResolvedValueOnce(Response.json({ kind: "denied" }, { status: 403 })).mockResolvedValueOnce(ok());
  vi.mocked(listActiveStaff).mockResolvedValue([staff, { ...staff, id: otherRepId }]);
  await openToday();
  const label = "Demo Rep · " + staff.id.slice(-8);
  screen.getByRole("option", { name: label + " (you)" });
  vi.mocked(getEvent).mockResolvedValue({
    ...event,
    revision: 3,
    follow_ups: [{ ...work, recipient_contact_id: plannerId }],
  });
  fireEvent.change(screen.getByLabelText("Note · Optional"), { target: { value: "My draft" } });
  fireEvent.click(screen.getByText("Save changes"));
  await waitFor(() => expect(session.recheck).toHaveBeenCalledOnce());
  expect(getEvent).toHaveBeenCalledOnce();
  expect(document.querySelector('a[href^="tel:"]')).toBeNull();
  await act(async () => verify(true));
  const current = await screen.findByText(/Currently assigned to/);
  expect(current.textContent).toContain(label);
  expect(current.textContent).toContain("Planner");
  expect(document.querySelector('a[href^="tel:"]')).toBeNull();
  expect(post).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("Review my edits"));
  screen.getByDisplayValue("My draft");
  expect(screen.getByRole("link", { name: /Call Planner/ }).getAttribute("href")).toBe("tel:+919876543211");
  fireEvent.click(screen.getByText("Save changes"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(post.mock.calls[1][0]).toBe("/api/crm/follow-ups");
  expect(postedChange(1)).toMatchObject({
    revision: 3,
    item: { recipient_contact_id: plannerId, note: "My draft" },
  });
});

it("does not steal focus from an invalid draft while current details load", async () => {
  await openToday();
  let release!: (value: EventRecord) => void;
  vi.mocked(getEvent).mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
  post.mockResolvedValueOnce(Response.json({ kind: "invalid" }, { status: 400 }));
  const note = screen.getByLabelText("Note · Optional");
  fireEvent.change(note, { target: { value: "First draft" } });
  fireEvent.click(screen.getByText("Save changes"));
  await screen.findByText(/Check the contact/);
  note.focus();
  fireEvent.change(note, { target: { value: "Still typing" } });
  await act(async () => release(event));
  await screen.findByText(/Currently assigned to/);
  expect(document.activeElement).toBe(note);
  screen.getByDisplayValue("Still typing");
});

it.each([
  { reason: "closed", latest: { ...event, stage: "lost" }, message: /This event is closed/ },
  { reason: "removed", latest: { ...event, follow_ups: [] }, message: /no longer open/ },
  {
    reason: "reassigned",
    latest: { ...event, follow_ups: [{ ...work, assignee_staff_id: otherRepId }] },
    message: /Currently assigned to/,
  },
  {
    reason: "rescheduled",
    latest: { ...event, follow_ups: [{ ...work, due_at: new Date(dayEnd(now)).toISOString() }] },
    message: /Currently assigned to/,
  },
])("keeps a conflicted Today draft read-only when $reason", async ({ latest, message }) => {
  await openToday();
  vi.mocked(getEvent).mockResolvedValue(latest);
  post.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  fireEvent.change(screen.getByLabelText("Note · Optional"), { target: { value: "Keep this" } });
  fireEvent.click(screen.getByText("Save changes"));
  const feedback = await screen.findByText(message);
  expect(document.activeElement).toBe(feedback.parentElement);
  expect(screen.queryByText("Review my edits")).toBeNull();
  expect(document.querySelector('a[href^="tel:"]')).toBeNull();
  screen.getByDisplayValue("Keep this");
  expect(post).toHaveBeenCalledOnce();
});

it("blocks save after review when the chosen assignee is no longer active", async () => {
  await openToday();
  vi.mocked(listActiveStaff).mockResolvedValue([staff]);
  post.mockResolvedValueOnce(Response.json({ kind: "invalid" }, { status: 400 }));
  fireEvent.change(screen.getByLabelText("Who will follow up?"), { target: { value: otherRepId } });
  fireEvent.click(screen.getByText("Save changes"));
  fireEvent.click(await screen.findByText("Review my edits"));
  screen.getByText(/Unavailable rep/);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save changes" }).disabled).toBe(true);
  expect(post).toHaveBeenCalledOnce();
});

it("retains a returned reminder when an old receipt arrives and the next Today read fails", async () => {
  post.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(ok());
  await openToday();
  fireEvent.change(screen.getByLabelText("Who will follow up?"), { target: { value: otherRepId } });
  fireEvent.click(screen.getByText("Save changes"));
  const retry = await screen.findByText("Retry save");
  vi.mocked(listToday)
    .mockResolvedValueOnce([{ ...row, event: { ...row.event, revision: 4 }, note: "Returned task" }])
    .mockRejectedValueOnce(Error("offline"));
  fireEvent(window, new Event("online"));
  const returned = await screen.findByRole("button", { name: /Returned task/ });
  fireEvent.click(retry);
  await screen.findByText(/Couldn’t refresh Today/);
  expect(returned.isConnected).toBe(true);
  expect(postedChange(1)).toEqual(postedChange());
});

it("warns on reload for Today drafts, pending saves and retries, even for a plain completion", async () => {
  const blocked = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  let reject!: (reason: Error) => void;
  post.mockReturnValueOnce(new Promise((_, fail) => (reject = fail)));
  await openToday();
  expect(blocked()).toBe(false);
  const note = screen.getByLabelText("Note · Optional");
  fireEvent.change(note, { target: { value: "Draft" } });
  expect(blocked()).toBe(true);
  fireEvent.change(note, { target: { value: work.note } });
  expect(blocked()).toBe(false);
  fireEvent.click(screen.getByText("Mark complete"));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(blocked()).toBe(true);
  reject(Error("offline"));
  await screen.findByText("Retry save");
  expect(blocked()).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(blocked()).toBe(false);
});

it("reports the real editing state while the dialog is suspended and a parent refresh arrives", async () => {
  const onEditingChange = vi.fn();
  const onChanged = vi.fn();
  const view = (visible: boolean, record = event) => (
    <CrmRoot>
      <ModalVisibility.Provider value={visible}>
        <EventSteps event={record} session={session} onChanged={onChanged} onEditingChange={onEditingChange} />
      </ModalVisibility.Provider>
    </CrmRoot>
  );
  const page = render(view(true));
  expect(onEditingChange).toHaveBeenLastCalledWith("closed");
  fireEvent.click(screen.getByRole("button", { name: /Call.*Bride/ }));
  const note = await screen.findByLabelText("Note · Optional");
  expect(onEditingChange).toHaveBeenLastCalledWith("open");
  fireEvent.change(note, { target: { value: "Draft" } });
  const newer = { ...event, revision: 8 };
  page.rerender(view(false, newer));
  expect(onEditingChange).toHaveBeenLastCalledWith("dirty");
  page.rerender(view(true, newer));
  screen.getByDisplayValue("Draft");
  expect(document.querySelector('a[href^="tel:"]')).toBeNull();
  fireEvent.change(note, { target: { value: work.note } });
  let reject!: (reason: Error) => void;
  post.mockReturnValueOnce(new Promise((_, fail) => (reject = fail)));
  fireEvent.click(screen.getByText("Mark complete"));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(postedChange().revision).toBe(event.revision);
  page.rerender(view(false, newer));
  expect(onEditingChange).toHaveBeenLastCalledWith("pending");
  reject(Error("offline"));
  await waitFor(() => expect(onEditingChange).toHaveBeenLastCalledWith("dirty"));
  page.rerender(view(true, newer));
  await screen.findByText("Retry save");
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(onEditingChange).toHaveBeenLastCalledWith("closed");
  expect(onChanged).toHaveBeenCalledWith(false);
});
