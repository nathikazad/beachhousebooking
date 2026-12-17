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
  completed_by: null, task: "Confirm details", deleted_at:null, deleted_by:null,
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
      person: { ...created, id: personId, full_name, phone_e164: i ? "+919876543211" : "+919876543210" },
    };
  }),
  follow_ups: [
    work,
    {
      ...work,
      id: crypto.randomUUID(),
      assignee: { display_name: "Other rep" },
      action: "send_quote", task:"Send quote",
      recipient_contact_id: plannerId,
      linked_recipient_id: plannerId,
      assignee_staff_id: otherRepId,
    },
  ],
};
const row: Reminder = { ...work, recipient: event.contacts[0], event: { revision: 2, functions, contacts:event.contacts } };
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
  expect(screen.getByRole("heading",{name:/^Today/})).toBeTruthy();
  const reminder = screen.getByRole("button", { name: /Bride/ });
  reminder.focus();
  vi.mocked(listOwnerAppointments).mockResolvedValueOnce([appointment("2026-12-17T10:00:00+05:30")]);
  await act(async () => {
    fireEvent(window, new Event("online"));
  });
  expect(screen.getByRole("heading",{name:/^Today/})).toBeTruthy();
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
    { ...row, due_at: "2026-12-17T09:00:02+05:30", task:"Visit" },
    { ...row, id: crypto.randomUUID(), due_at: "2026-12-17T17:00:00+05:30", task:"Call" },
  ]);
  await act(async () => {
    render(<TodayList session={session} />);
  });
  const buttons = screen.getAllByRole("button",{name:/Bride/});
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
  expect(screen.getByRole("heading",{name:/^Today/})).toBeTruthy();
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
  expect(screen.getByText(/Loading reminders/).textContent).toMatch(/Loading/);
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
  vi.mocked(listToday).mockResolvedValueOnce([{ ...row, task:"Visit reminder" }]);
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
