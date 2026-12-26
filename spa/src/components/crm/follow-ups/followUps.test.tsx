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
import { context, TodayList } from "./TodayList";
import { rememberTodayVisit, takeTodayVisit } from "../events/returnPosition";
import { EventSteps } from "./EventSteps";
import type { Session } from "./model";

vi.mock("../../../utils/lib/crm/reads", () => ({ getEvent: vi.fn(), listActiveStaff: vi.fn() }));
vi.mock("../../../utils/lib/crm/today", async (original) => ({
  ...(await original<typeof import("../../../utils/lib/crm/today")>()),
  listToday: vi.fn(),
}));
const push = vi.fn();
const beforePopState = vi.fn();
vi.mock("next/router", () => ({ useRouter: () => ({ push, beforePopState, asPath: "/crm" }) }));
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
  task: "Confirm details",
  deleted_at: null,
  deleted_by: null,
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
    name: "Wedding",
    event_date: "2027-02-10",
    event_month: null,
  },
];
it("describes a Today visit with each function’s own date precision", () => {
  expect(context([
    { name: "Haldi", event_date: null, event_month: null, start_time: null },
    { name: "Reception", event_date: null, event_month: "2027-02", start_time: null },
    { name: "Wedding", event_date: "2027-02-14", event_month: null, start_time: "16:00" },
  ])).toBe("Wedding · 14 Feb 2027 / Reception · February 2027 / Haldi · Date not decided");
});

const event: EventRecord = {
  booking_stage: null, fully_confirmed: false, booking_review: false,
  held_count: 0, confirmed_count: 0, legacy_review: false, manual_stage_unknown: false,
  quotes: [],
  previous_quotes: [],
  quote_needs_review: false,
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
      task: "Send quote",
      recipient_contact_id: plannerId,
      linked_recipient_id: plannerId,
      assignee_staff_id: otherRepId,
    },
  ],
};
const row: Reminder = {
  ...work,
  recipient: event.contacts[0],
  event: { revision: 2, functions, contacts: event.contacts },
};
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
  screen.getByText("You have no reminders or site visits due today.");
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
  vi.mocked(listToday).mockResolvedValue([
    row,
    { ...row, id: "other", task: "Sent", completed_at: now.toISOString() },
  ]);
  vi.mocked(listOwnerAppointments)
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce([appointment(new Date().toISOString())]);
  render(<TodayList session={session} />);
  await screen.findByRole("alert");
  expect(screen.getByText("Sent").tagName).toBe("S");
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
  expect(screen.getByRole("heading", { name: /^Today/ })).toBeTruthy();
  const reminder = screen.getByRole("button", { name: /Bride/ });
  reminder.focus();
  vi.mocked(listOwnerAppointments).mockResolvedValueOnce([appointment("2026-12-17T10:00:00+05:30")]);
  await act(async () => {
    fireEvent(window, new Event("online"));
  });
  expect(screen.getByRole("heading", { name: /^Today/ })).toBeTruthy();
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

it("keeps visits and calls in time order and moves a passed visit without a new read", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-17T09:00:00+05:30"));
  vi.mocked(listToday).mockResolvedValue([
    { ...row, due_at: "2026-12-17T09:00:02+05:30", task: "Visit" },
    { ...row, id: crypto.randomUUID(), due_at: "2026-12-17T17:00:00+05:30", task: "Call" },
  ]);
  await act(async () => {
    render(<TodayList session={session} />);
  });
  const buttons = screen.getAllByRole("button", { name: /Bride/ });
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
  expect(screen.getByRole("heading", { name: /^Today/ })).toBeTruthy();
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
  expect(screen.getAllByRole("status", { name: "Loading" }).length).toBeGreaterThan(0);
  await act(async () => release([]));
  expect(screen.getByText("You’re all caught up")).toBeTruthy();
});

it("links each Today visit to its own appointment and keeps Visit reminders separate", async () => {
  const start = india(new Date()).startOf("day");
  const morning = appointment(start.clone().hour(11).minute(17).toISOString());
  const evening = {
    ...appointment(start.clone().hour(17).minute(23).toISOString()),
    id: crypto.randomUUID(),
    note: "Meet the planner",
  };
  vi.mocked(listToday).mockResolvedValueOnce([{ ...row, task: "Visit reminder" }]);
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
  await userEvent.click(screen.getByRole("button", { name: /^Visit reminder/ }));
  const editor = within(await screen.findByRole("dialog"));
  expect((await editor.findByRole("link", { name: "Open event" })).getAttribute("href")).toBe(
    "/crm/event?id=" + eventId + "&from=today",
  );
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
  const list = (
    <div ref={scroll}>
      <TodayList session={session} scroll={scroll} />
    </div>
  );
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
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(document.activeElement).toBe(other);
});

it("keeps the exact row focused when a stored Today offset is invalid", async () => {
  const plan = appointment(india(new Date()).startOf("day").toISOString());
  vi.mocked(listOwnerAppointments).mockResolvedValueOnce([plan]);
  sessionStorage.setItem(
    "crm-today-position",
    JSON.stringify({
      staffId: staff.id,
      eventId: plan.event_id,
      appointmentId: plan.id,
      entry: history.state?.key,
      offset: "invalid",
    }),
  );
  const scroll = React.createRef<HTMLDivElement>();
  render(
    <div ref={scroll}>
      <TodayList session={session} scroll={scroll} />
    </div>,
  );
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
  render(
    <div ref={scroll}>
      <TodayList session={session} scroll={scroll} />
    </div>,
  );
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
    const list = (
      <div ref={scroll}>
        <TodayList session={session} scroll={scroll} />
      </div>
    );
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

const taskField = () => screen.getByRole("textbox", { name: "Task" });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
function setTask(value: string) {
  fireEvent.change(taskField(), { target: { value } });
}
function details(automatic = false) {
  const onChanged = vi.fn();
  const props = {
    event: { ...event, follow_ups: [] },
    session,
    onChanged,
    arrival: automatic ? { prompt: true } : undefined,
  };
  const view = render(<EventSteps {...props} />);
  if (!automatic) click("Add reminder");
  return { view, props, onChanged };
}

function schedule() {
  click(/^Choose date/);
  click("Next month");
  const date = india(new Date()).add(1, "month").date(8);
  click(date.format("dddd, D MMMM YYYY"));
  click(/^Choose time/);
  const wheel = (name: string) => screen.getByRole("spinbutton", { name });
  fireEvent.keyDown(wheel("Hour"), { key: "Home" });
  fireEvent.keyDown(wheel("Minute"), { key: "ArrowDown" });
  fireEvent.keyDown(wheel("AM or PM"), { key: "End" });
  expect(screen.getByRole("button", { name: "Add" })).toHaveProperty("disabled", true);
  click("Done");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Choose time, 13:01");
  return date.format("YYYY-MM-DD") + "T13:01+05:30";
}

it.each(["cancel", "escape", "backdrop"])(
  "dismisses the automatic sheet once without creating work by %s",
  (mode) => {
    const { props, view, onChanged } = details(true);
    expect(screen.getByRole("dialog", { name: "New reminder" })).toBeTruthy();
    screen.getByText("Event saved");
    const dialog = screen.getByRole("dialog");
    if (mode === "cancel") click("Cancel");
    if (mode === "escape") fireEvent(dialog, new Event("cancel", { cancelable: true }));
    if (mode === "backdrop") fireEvent.click(dialog);
    view.rerender(<EventSteps {...props} event={{ ...props.event, revision: 5 }} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("No reminders yet")).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  },
);

it("adds a single task in India time through the calendar and accessible wheels, replaying an uncertain result", async () => {
  post.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(ok());
  const { onChanged } = details();
  expect(screen.getAllByRole("textbox")).toHaveLength(1);
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
  setTask("  ");
  const due_at = schedule();
  expect(screen.getByRole("button", { name: "Add" })).toHaveProperty("disabled", true);
  setTask("Confirm the menu");
  click("Add");
  await screen.findByText("Retry");
  expect(taskField()).toHaveProperty("value", "Confirm the menu");
  const cmd = postedChange();
  expect(cmd.operation).toBe("add");
  expect(cmd.item).toEqual({ task: "Confirm the menu", due_at });
  click("Retry");
  await waitFor(() => expect(onChanged).toHaveBeenCalledExactlyOnceWith(true));
  expect(postedChange(1)).toEqual(cmd);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps the task editable after a failed add without overwriting new input on retry", async () => {
  post.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(ok());
  const { onChanged } = details();
  setTask("Original");
  schedule();
  click("Add");
  await screen.findByText("Retry");
  setTask("Corrected");
  click("Add");
  await waitFor(() => expect(onChanged).toHaveBeenCalledOnce());
  expect(postedChange(1).item?.task).toBe("Corrected");
  expect(postedChange(1).revision).toBe(postedChange().revision);
  expect(postedChange(1).request_id).toBe(postedChange().request_id);
});

it("preserves overdue text on Today, validates future time and restores focus on cancel", async () => {
  const opener = await selectToday();
  expect(taskField()).toHaveProperty("value", work.task);
  expect(screen.getByText(/Choose a future/)).toBeTruthy();
  setTask("Changed");
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  const unload = new Event("beforeunload", { cancelable: true });
  fireEvent(window, unload);
  expect(unload.defaultPrevented).toBe(true);
  click("Cancel");
  await waitFor(() => expect(document.activeElement).toBe(opener));
  expect(post).not.toHaveBeenCalled();
});

it("completes directly from Today, locks repeated clicks and refreshes Completed", async () => {
  const pending = Promise.withResolvers<Response>();
  post.mockReturnValueOnce(pending.promise);
  vi.mocked(listToday)
    .mockResolvedValueOnce([row])
    .mockResolvedValue([{ ...row, completed_at: new Date().toISOString() }]);
  render(<TodayList session={session} />);
  const circle = await screen.findByLabelText("Complete " + work.task);
  fireEvent.click(circle);
  fireEvent.click(circle);
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(postedChange()).toMatchObject({ operation: "complete", work_id: work.id, item: null });
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => pending.resolve(ok()));
  await screen.findByText("Completed today · 1");
  expect(screen.getByText(work.task).tagName).toBe("S");
  expect(screen.queryByLabelText("Complete " + work.task)).toBeNull();
});

it("unchecks a reminder completed today and returns it to the open list", async () => {
  const saving = Promise.withResolvers<Response>();
  post.mockReturnValueOnce(saving.promise);
  vi.mocked(listToday)
    .mockResolvedValueOnce([{ ...row, completed_at: new Date().toISOString() }])
    .mockImplementation(() => new Promise(() => {}));
  render(<TodayList session={session} />);
  await screen.findByText("Completed today · 1");
  const check = screen.getByLabelText("Mark " + work.task + " as not done");
  fireEvent.click(check);
  fireEvent.click(check);
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(postedChange()).toMatchObject({
    operation: "reopen",
    work_id: work.id,
    revision: row.event.revision,
    item: null,
  });
  await act(async () => saving.resolve(ok()));
  await screen.findByText("Completed today · 0");
  expect(screen.getByLabelText("Complete " + work.task)).toBeTruthy();
  await waitFor(() => expect(document.activeElement?.getAttribute("aria-haspopup")).toBe("dialog"));
  expect(document.activeElement?.textContent).toContain(work.task);
});

it("deletes through the accessible edit action and restores the same id against the returned revision", async () => {
  post.mockResolvedValueOnce(ok()).mockResolvedValueOnce(Response.json({ revision: 4 }));
  await selectToday();
  click("Delete reminder");
  const undo = await screen.findByText("Undo");
  expect(document.activeElement).toBe(undo);
  expect(postedChange()).toMatchObject({ operation: "delete", work_id: work.id, revision: 2, item: null });
  click("Undo");
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  expect(postedChange(1)).toMatchObject({ operation: "restore", work_id: work.id, revision: 3, item: null });
  expect(postedChange().request_id).not.toBe(postedChange(1).request_id);
});

it("retains a stale draft through staff checks, reviews fresh details and uses their revision", async () => {
  const future = { ...work, due_at: "2099-05-10T10:00:00+05:30" };
  post.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 })).mockResolvedValueOnce(ok());
  vi.mocked(getEvent).mockResolvedValueOnce({
    ...event,
    revision: 7,
    follow_ups: [{ ...future, due_at: "2099-05-10T15:00:55.987+05:30" }],
  });
  const changed = vi.fn();
  const page = (visible: boolean) => (
    <ModalVisibility.Provider value={visible}>
      <EventSteps event={{ ...event, follow_ups: [future] }} session={session} onChanged={changed} />
    </ModalVisibility.Provider>
  );
  const view = render(page(true));
  click(/^Confirm details/);
  setTask("Updated");
  view.rerender(page(false));
  view.rerender(page(true));
  click("Save");
  await screen.findByText("Review my edits");
  expect(taskField()).toHaveProperty("value", "Updated");
  click("Review my edits");
  click("Save");
  await waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(postedChange(1)).toMatchObject({
    revision: 7,
    item: { task: "Updated", due_at: "2099-05-10T15:00:55.987+05:30" },
  });
});

it("keeps a revised draft visible when the first add actually committed and blocks a duplicate", async () => {
  post
    .mockRejectedValueOnce(Error("response lost"))
    .mockResolvedValueOnce(Response.json({ kind: "changed_retry" }, { status: 409 }));
  const { onChanged } = details();
  setTask("Initial task");
  schedule();
  click("Add");
  await screen.findByText("Retry");
  setTask("My correction");
  click("Add");
  await screen.findByText(/earlier version was saved/);
  expect(taskField()).toHaveProperty("value", "My correction");
  expect(postedChange(1).request_id).toBe(postedChange().request_id);
  expect(screen.queryByText("Review my edits")).toBeNull();
  expect(screen.getByRole("button", { name: "Add" })).toHaveProperty("disabled", true);
  click("Discard edits and reload");
  expect(onChanged).toHaveBeenCalledExactlyOnceWith(false);
});

it("merges simultaneous wheel movements instead of restoring an older hour or minute", () => {
  details();
  click("Choose time");
  const wheels = screen.getAllByRole("spinbutton");
  act(() => {
    [7, 25, 1].forEach((offset, i) => {
      wheels[i].scrollTop = offset * 39;
      fireEvent.scroll(wheels[i]);
    });
  });
  click("Done");
  expect(screen.getByRole("button", { name: "Choose time, 20:25" })).toBeTruthy();
});

it("retries an unconfirmed completion without asking for another task", async () => {
  post.mockRejectedValueOnce(Error("response lost")).mockResolvedValueOnce(ok());
  render(<TodayList session={session} />);
  fireEvent.click(await screen.findByLabelText("Complete " + work.task));
  await screen.findByRole("dialog", { name: "Check reminder" });
  click("Retry");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(postedChange(1)).toEqual(postedChange());
  expect(postedChange().item).toBeNull();
});

it("does not date a recovered completion by its retry after India midnight", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-17T18:29:59Z"));
  vi.mocked(listToday)
    .mockResolvedValueOnce([{ ...row, due_at: "2026-12-17T12:00:00+05:30" }])
    .mockRejectedValue(Error("offline"));
  post.mockRejectedValueOnce(Error("response lost")).mockResolvedValueOnce(ok());
  await act(async () => { render(<TodayList session={session} />); });
  await act(async () => { click("Complete " + work.task); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
  await act(async () => { click("Retry"); });
  expect(postedChange(1)).toEqual(postedChange());
  expect(screen.queryByText("Completed today · 1")).toBeNull();
  expect(screen.queryByLabelText("Complete " + work.task)).toBeNull();
});

it("opens the current India month for a long-overdue task and ignores the restored Today entry", async () => {
  vi.mocked(listToday).mockResolvedValue([{ ...row, due_at: "2012-01-02T10:30:00+05:30" }]);
  await selectToday();
  click(/^Choose date/);
  screen.getByText(india(new Date()).format("MMMM YYYY"));
  expect(screen.getByRole("button", { name: "Previous month" })).toHaveProperty("disabled", true);
  expect(beforePopState.mock.lastCall?.[0]({ as: "/crm" })).toBe(true);
  expect(taskField()).toHaveProperty("value", work.task);
});

it("checks the current clock when selecting a date after leaving a blank sheet open", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-06-04T09:00:00+05:30"));
  details();
  setTask("Check menu");
  vi.setSystemTime(new Date("2030-06-04T11:00:00+05:30"));
  click("Choose date");
  click("Tuesday, 4 June 2030");
  screen.getByText(/Choose a future/);
  expect(screen.getByRole("button", { name: "Add" })).toHaveProperty("disabled", true);
});

it("retries a deletion even with an expanded time picker", async () => {
  post.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(ok());
  await selectToday();
  click(/^Choose time/);
  click("Delete reminder");
  await screen.findByText("Retry");
  click("Retry");
  await screen.findByText("Undo");
  expect(postedChange(1)).toEqual(postedChange());
});

it("preserves sub-minute precision when only the task changes", async () => {
  const due_at = "2099-05-10T10:00:42.123456+05:30";
  post.mockResolvedValueOnce(ok());
  render(
    <EventSteps
      event={{ ...event, follow_ups: [{ ...work, due_at }] }}
      session={session}
      onChanged={vi.fn()}
    />,
  );
  click(/^Confirm details/);
  setTask("Reworded");
  click("Save");
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(postedChange().item?.due_at).toBe(due_at);
});

it("moves a completion immediately and uses its revision for the next sibling during a delayed read", async () => {
  const next = { ...row, id: crypto.randomUUID(), task: "Second" };
  vi.mocked(listToday)
    .mockResolvedValueOnce([row, next])
    .mockImplementation(() => new Promise(() => {}));
  post.mockResolvedValueOnce(ok()).mockResolvedValueOnce(Response.json({ revision: 4 }));
  render(<TodayList session={session} />);
  fireEvent.click(await screen.findByLabelText("Complete " + work.task));
  await screen.findByText("Completed today · 1");
  click("Complete Second");
  await screen.findByText("Completed today · 2");
  expect(postedChange(1).revision).toBe(3);
});

it("protects browser Back while an inline write or its retry is outstanding", async () => {
  const saving = Promise.withResolvers<Response>();
  post.mockReturnValueOnce(saving.promise);
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  try {
    render(<TodayList session={session} />);
    fireEvent.click(await screen.findByLabelText("Complete " + work.task));
    const back = () => beforePopState.mock.lastCall![0]({ as: "/crm/events" });
    expect(back()).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    await act(async () => saving.reject(new TypeError("offline")));
    await screen.findByText("Retry");
    expect(back()).toBe(false);
    expect(confirm).toHaveBeenCalledOnce();
    expect(forward).toHaveBeenCalledTimes(2);
    screen.getByText("Retry");
  } finally {
    forward.mockRestore();
    confirm.mockRestore();
  }
});

it("never attributes a structured completion without a snapshot to the primary contact", async () => {
  vi.mocked(listToday).mockResolvedValue([
    { ...row, completed_at: new Date().toISOString(), recipient_contact_id: plannerId, recipient: null },
  ]);
  render(<TodayList session={session} />);
  await screen.findByText(/Former contact/);
  expect(screen.queryByText(/Bride/)).toBeNull();
});

it.each([false, true])(
  "offers Undo after deleting on Details until another change moves the event (changed %s)",
  async (changed) => {
    post.mockResolvedValueOnce(ok()).mockResolvedValueOnce(Response.json({ revision: 4 }));
    const props = { event: { ...event, follow_ups: [work] }, session, onChanged: vi.fn() };
    const view = render(<EventSteps {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /^Confirm details/ }));
    fireEvent.click(await screen.findByText("Delete reminder"));
    await screen.findByText("Undo");
    // The refresh after the delete reaches the deletion's own revision.
    view.rerender(<EventSteps {...props} event={{ ...props.event, follow_ups: [], revision: 3 }} />);
    expect(screen.getByText("Undo")).toBeTruthy();
    if (changed) {
      // e.g. a Notes save: restore would be rejected as stale, so withdraw it.
      view.rerender(<EventSteps {...props} event={{ ...props.event, follow_ups: [], revision: 4 }} />);
      expect(screen.queryByText("Undo")).toBeNull();
      expect(post).toHaveBeenCalledOnce();
      return;
    }
    fireEvent.click(screen.getByText("Undo"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(postedChange(1)).toMatchObject({ operation: "restore", work_id: work.id, revision: 3 });
  },
);
