// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import NewEventPage from "../../pages/crm/new";
import * as intake from "./intake/Intake";
import EventPage from "../../pages/crm/event";
import { QuoteOutcomeSheet } from "./outcomes";
import { SaveHandoff } from "./intake/handoff";
import { EventsView } from "./events/EventsView";
import { Workspace } from "./Workspace";
import type { BookingList } from "../../utils/lib/crm/bookingLinks";
import { plainQuote } from "../../utils/lib/crm/quotes";
import { functionChoices } from "../../utils/lib/crm/functionChoices";
import { getEvent, readEventRevision, listActiveStaff, assertCurrentStaff, type EventRecord } from "../../utils/lib/crm/reads";
import { listSearchContacts } from "../../utils/lib/crm/searchContacts";
import { readProgress } from "../../utils/lib/crm/progress";
import { readVisits, visitIndicator } from "../../utils/lib/crm/visits";
import { readAppointments } from "../../utils/lib/crm/appointments";
import { listTimeline } from "../../utils/lib/crm/timeline";
import { rememberPosition, rememberTodayVisit, takeTimelinePosition, takeTodayVisit } from "./events/returnPosition";
import { requestPhotos } from "./photos/requests";
import { readLinks, request as bookingRequest, RequestProblem } from "./bookings/request";
import { ModalVisibility } from "./ui/feedback";
import { stubDialog } from "./ui/stubDialog";
const { router, session } = vi.hoisted(() => ({
  router: {
    query: {
      id: "12345678-0000-4567-b123-000000000001",
      from: "today",
      appointment: undefined as string | string[] | undefined,
    },
    replace: vi.fn(),
    push: vi.fn(),
    back: vi.fn(),
    isReady: true,
    beforePopState: vi.fn(),
  },
  session: {
    client: {
      auth: {
        getSession: async () => ({ data: { session: { access_token: "fixture", user: { id: "test" } } } }),
      },
    },
    staff: { id: "rep", auth_user_id: "test", display_name: "Rep" },
    signOut: vi.fn(),
    avatarUrl: "https://example.com/staff.png",
    recheck: vi.fn(),
    listVersion: 0,
  },
}));
vi.mock("../../utils/lib/crm/today", async (original) => ({
  ...(await original<typeof import("../../utils/lib/crm/today")>()),
  listToday: vi.fn(async () => []),
}));
vi.mock("../../utils/lib/crm/appointments", () => ({ readAppointments:vi.fn(async()=>[]), listOwnerAppointments:vi.fn(async()=>[]) }));
vi.mock("../../utils/lib/crm/progress", () => ({ readProgress: vi.fn() }));
vi.mock("../../utils/lib/crm/searchContacts", () => ({ listSearchContacts: vi.fn() }));
vi.mock("next/router", () => ({ useRouter: () => router }));
vi.mock("./bookings/request", async (original) => ({
  ...(await original<typeof import("./bookings/request")>()),
  readLinks: vi.fn(async () => ({ links: [], covered: [], review: "fixture" })),
  request: vi.fn(),
}));
vi.mock("./photos/requests", () => ({ requestPhotos: vi.fn(async () => Response.json([])) }));
vi.mock("./session", () => ({ useCrmSession: () => session }));
vi.mock("../../utils/lib/crm/reads", () => ({ getEvent: vi.fn(), readEventRevision: vi.fn(async () => 1), listActiveStaff: vi.fn(), assertCurrentStaff: vi.fn(async () => {}) }));
vi.mock("../../utils/lib/crm/visits", async (original) => ({
  ...(await original<typeof import("../../utils/lib/crm/visits")>()),
  readVisits: vi.fn(async () => []),
  changedVisitRevision: vi.fn(async () => null),
}));
vi.mock("../../utils/lib/crm/timeline", async (original) => ({
  ...(await original<typeof import("../../utils/lib/crm/timeline")>()),
  listTimeline: vi.fn(),
}));
beforeEach(() => { vi.mocked(readProgress).mockResolvedValue({ history: [], names: new Map() }); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  session.listVersion = 0;
  router.query.from = "today";
  router.query.appointment = undefined;
  takeTimelinePosition(session.staff.id);
  takeTodayVisit(session.staff.id);
  sessionStorage.clear();
  vi.useRealTimers();
});
const record = {
  id: router.query.id,
  revision: 1,
  stage: "new_inquiry",
  contacts: [
    { id: "contact", is_primary: true, person: { full_name: "Sample", phone_e164: "+919876543210" } },
  ],
  follow_ups: [
    {
      id: "reminder", task:"Call Sample",
      closed_by_event: false,
      assignee_staff_id: "second",
      recipient_contact_id: "contact",
      assignee: { display_name: "Demo One" },
      action: "call",
      due_at: "2099-12-17T18:35:00Z",
    },
  ],
  owner_staff_id: "first",
  budget_paise: 0,
  estimate_paise: null,
  received_on: "2026-12-17",
  channel: "call",
  owner: { display_name: "Thejas" },
  functions: [
    {
      id: "f",
      name: "Reception",
      event_date: null,
      start_time: "18:00:00",
      end_time: null,
      guest_count: 0,
      notes: null,
    },
  ],
  notes: null,
} as unknown as EventRecord;

async function edit(latest: string) {
  vi.mocked(getEvent)
    .mockResolvedValueOnce(record)
    .mockResolvedValueOnce({ ...record, notes: latest, revision: 2 });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ revision: 3 }));
  vi.stubGlobal("fetch", fetch);
  render(<EventPage />);
  await screen.findByLabelText("Notes");
  await userEvent.type(screen.getByRole("textbox"), "My draft");
  return fetch;
}

it("saves changed notes on blur only once, then leaves after a pending save", async () => {
  vi.mocked(getEvent).mockResolvedValueOnce({ ...record, notes: "Garden entrance" });
  const result = Promise.withResolvers<Response>();
  const post = vi.fn().mockReturnValue(result.promise);
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  const field = await screen.findByRole("textbox", { name: "Notes" });
  await userEvent.click(field);
  await userEvent.tab();
  expect(post).not.toHaveBeenCalled();
  await userEvent.type(field, " after noon");
  expect(post).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  screen.getByText("Saving…");
  expect(router.replace).not.toHaveBeenCalled();
  expect(post).toHaveBeenCalledOnce();
  expect(JSON.parse(post.mock.calls[0][1].body).notes).toBe("Garden entrance after noon");
  await act(async () => result.resolve(Response.json({ revision: 2 })));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/crm"));
});

it("opens the tapped editor after the notes save it started is confirmed", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  const result = Promise.withResolvers<Response>();
  const post = vi.fn().mockReturnValue(result.promise);
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  const field = await screen.findByLabelText("Notes");
  await userEvent.type(field, "Garden gate");
  const editInquiry = screen.getByRole("button", { name: "Edit inquiry" });
  expect(editInquiry).toHaveProperty("disabled", false);
  await userEvent.click(editInquiry);
  expect(post).toHaveBeenCalledOnce();
  expect(screen.queryByText("Edit inquiry details")).toBeNull();
  await act(async () => result.resolve(Response.json({ revision: 2 })));
  await screen.findByText("Edit inquiry details");
});

it("saves notes first when a control is activated without moving focus", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  const result = Promise.withResolvers<Response>();
  const post = vi.fn().mockReturnValue(result.promise);
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  const field = await screen.findByLabelText("Notes");
  await userEvent.type(field, "Garden gate");
  expect(document.activeElement).toBe(field);
  fireEvent.click(screen.getByRole("button", { name: "Edit inquiry" }));
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(screen.queryByText("Edit inquiry details")).toBeNull();
  await act(async () => result.resolve(Response.json({ revision: 2 })));
  await screen.findByText("Edit inquiry details");
});

it("drops a held tap when the rep switches tabs before the notes save returns", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  const result = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(result.promise));
  render(<EventPage />);
  await userEvent.type(await screen.findByLabelText("Notes"), "Garden gate");
  await userEvent.click(screen.getByRole("button", { name: "Edit inquiry" }));
  await userEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  await act(async () => result.resolve(Response.json({ revision: 2 })));
  await userEvent.click(screen.getByRole("tab", { name: "Event details" }));
  await screen.findByLabelText("Notes");
  expect(screen.queryByText("Edit inquiry details")).toBeNull();
});

it("discards a held tap when Back is pressed before the notes save returns", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  const result = Promise.withResolvers<Response>();
  const post = vi.fn().mockReturnValue(result.promise);
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.type(await screen.findByLabelText("Notes"), "Garden gate");
  await userEvent.click(screen.getByRole("button", { name: "Edit inquiry" }));
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  await act(async () => result.resolve(Response.json({ revision: 2 })));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/crm"));
  expect(screen.queryByText("Edit inquiry details")).toBeNull();
  expect(post).toHaveBeenCalledOnce();
});

it("opens a tapped reminder once the notes save it started is confirmed", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValue(record);
  const result = Promise.withResolvers<Response>();
  const post = vi.fn().mockReturnValue(result.promise);
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.type(await screen.findByLabelText("Notes"), "Garden gate");
  const reminder = screen.getByRole("button", { name: /^Call Sample/ });
  expect(reminder).toHaveProperty("disabled", false);
  await userEvent.click(reminder);
  expect(screen.queryByText("Edit reminder")).toBeNull();
  await act(async () => result.resolve(Response.json({ revision: 2 })));
  await screen.findByText("Edit reminder");
  expect(post).toHaveBeenCalledOnce();
});

it("recovers from an interrupted notes save without replaying the dropped tap", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValue(record);
  const post = vi
    .fn()
    .mockRejectedValueOnce(new DOMException("The operation timed out.", "TimeoutError"))
    .mockResolvedValueOnce(Response.json({ revision: 2 }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.type(await screen.findByLabelText("Notes"), "Garden gate");
  await userEvent.click(screen.getByRole("button", { name: /^Call Sample/ }));
  await screen.findByText("Not saved");
  expect(screen.queryByText("Edit reminder")).toBeNull();
  expect(screen.getByRole("button", { name: /^Call Sample/ })).toHaveProperty("disabled", true);
  await userEvent.click(screen.getByText("Retry save"));
  await screen.findByText("Saved");
  expect(JSON.parse(post.mock.calls[1][1].body).notes).toBe("Garden gate");
  expect(screen.queryByText("Edit reminder")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /^Call Sample/ }));
  await screen.findByText("Edit reminder");
});

it("drops a tap that waited too long behind a slow notes save", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  const result = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(result.promise));
  render(<EventPage />);
  await userEvent.type(await screen.findByLabelText("Notes"), "Garden gate");
  await userEvent.click(screen.getByRole("button", { name: "Edit inquiry" }));
  const later = Date.now() + 4000;
  vi.spyOn(Date, "now").mockReturnValue(later);
  await act(async () => result.resolve(Response.json({ revision: 2 })));
  await screen.findByText("Saved");
  expect(screen.queryByText("Edit inquiry details")).toBeNull();
  vi.mocked(Date.now).mockRestore();
});

it("drops a tap held behind a failed notes save and keeps the draft in charge", async () => {
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  const post = vi.fn().mockRejectedValueOnce(Error("offline"));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.type(await screen.findByLabelText("Notes"), "Garden gate");
  await userEvent.click(screen.getByRole("button", { name: "Edit inquiry" }));
  await screen.findByText("Not saved");
  expect(screen.queryByText("Edit inquiry details")).toBeNull();
  expect(screen.getByRole("button", { name: "Edit inquiry" })).toHaveProperty("disabled", true);
  expect(screen.getByDisplayValue("Garden gate")).toBeTruthy();
});

it("keeps a failed autosave editable and retries only on request", async () => {
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  const post = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(Response.json({ revision: 2 }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  const field = await screen.findByLabelText("Notes");
  await userEvent.type(field, "Garden gate");
  await userEvent.keyboard("{Control>}{Enter}{/Control}");
  await screen.findByText("Not saved");
  await userEvent.type(field, " at noon");
  await userEvent.tab();
  expect(post).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByText("Retry save"));
  await screen.findByText("Saved");
  expect(JSON.parse(post.mock.calls[1][1].body).notes).toBe("Garden gate at noon");
});

it("preserves a draft on conflict and confirms before returning to Today", async () => {
  const fetch = await edit("Other rep");
  vi.stubGlobal("confirm", () => false);
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.replace).not.toHaveBeenCalled();
  await screen.findByText("Other rep");
  expect(screen.getByDisplayValue("My draft")).toBeTruthy();
  await userEvent.click(screen.getByText("Save my notes"));
  await screen.findByText("Saved");
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ id: record.id, revision: 2, notes: "My draft" });
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.replace).toHaveBeenCalledWith("/crm");
});
it("recognizes a committed retry without another revision", async () => {
  const fetch = await edit("My draft");
  await userEvent.tab();
  await screen.findByText("Saved");
  expect(fetch).toHaveBeenCalledOnce();
});
it("shows the staff photo, falls back to initials and signs out from Account", async () => {
  stubDialog();
  render(<Workspace tab="today" />);
  const trigger = screen.getByRole("button", { name: "Account" });
  await userEvent.click(trigger);
  const panel = screen.getByRole("dialog", { name: "Staff account" });
  const photo = panel.querySelector("img")!;
  expect(photo.src).toBe(session.avatarUrl);
  fireEvent.error(photo);
  expect(trigger.textContent).toBe("R");
  within(panel).getByText("Rep");
  await userEvent.click(within(panel).getByRole("button", { name: "Sign out" }));
  expect(session.signOut).toHaveBeenCalledOnce();
});

it("keeps Account and Events navigation available without Team review on Today", async () => {
  stubDialog();
  render(<Workspace tab="today" />);
  await userEvent.click(screen.getByRole("button", { name: "Account" }));
  screen.getByRole("dialog", { name: "Staff account" });
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("button", { name: "Team review" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Events" }));
  expect(router.push).toHaveBeenCalledWith("/crm/events");
});

it("confirms approval quietly on empty, refreshes on return and shows undated events and opens both intake paths", async () => {
  stubDialog();
  session.recheck.mockResolvedValue(true);
  vi.mocked(listTimeline)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      {
        ...record,
        stage: "new_inquiry",
        estimatePaise: null,
        visit: null,
        ownerPhotoUrl: null,
        functions: [{ name: "Wedding", position: 1, event_date: null }],
      },
    ]);
  const { rerender } = render(<Workspace tab="events" />, { wrapper: EventsView });
  await screen.findByText("No events yet");
  // An empty list confirms membership without the full staff check that hides the CRM.
  expect(assertCurrentStaff).toHaveBeenCalledOnce();
  expect(session.recheck).not.toHaveBeenCalled();
  screen.getByText("Scan a paper form or enter the details to add your first event.");
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Filters" })).toBeNull();
  screen.getByRole("button", { name: "Account" });
  const add = screen.getByText("Add event");
  await userEvent.click(add);
  const chooser = within(screen.getByRole("dialog", { name: "New event" }));
  chooser.getByText("Scan a paper form");
  chooser.getByText("Enter details");
  await userEvent.click(chooser.getByRole("button", { name: "Close" }));
  expect(document.activeElement).toBe(add);
  session.listVersion++;
  rerender(<Workspace tab="events" />);
  await screen.findByText("Date not decided");
  expect(screen.queryByText("No events yet")).toBeNull();
  screen.getByRole("searchbox");
  expect(screen.getByText("No quote yet")).toBeTruthy();
  expect(screen.queryByText(/₹/)).toBeNull();
  await userEvent.click(screen.getByLabelText("Add event"));
  await userEvent.click(screen.getByText("Scan a paper form"));
  expect(router.push).toHaveBeenCalledWith("/crm/new?scan=1");
  await userEvent.click(screen.getByText("Enter details"));
  expect(router.push).toHaveBeenCalledWith("/crm/new");
});

it("keeps the saved record in review order and leaves history to Progress", async () => {
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  render(<EventPage />);
  const details = within(await screen.findByRole("tabpanel", { name: "Event details" }));
  const headings = details.getAllByRole("heading").map((heading) => heading.textContent);
  const sections = ["Contacts · 1", "Reception", "Services", "Budget and quote",
    "Inquiry details", "Notes", "Reminders 1"];
  expect(details.queryByText("Latest updates")).toBeNull();
  expect(readProgress).not.toHaveBeenCalled();
  expect(headings.filter((heading) => sections.includes(heading!))).toEqual(sections);
});

it("reads the saved owner and reminder with its India date", async () => {
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  render(<EventPage />);
  await screen.findByText("Tejas");
  expect(screen.getByRole("button",{name:/^Call Sample/}).textContent).toContain("18 Dec 2099 · 12:05 am");
  expect(screen.getByRole("link", { name: "Call Sample" }).getAttribute("href")).toBe("tel:+919876543210");
  for (const label of ["Date not decided", "From 6 pm IST", "0 guests", "₹0"])
    expect(screen.getByText(label)).toBeTruthy();
});

const scheduled: EventRecord = {
  ...record,
  functions: [{
    ...record.functions[0],
    event_date: "2027-02-12",
    end_time: "20:00:00",
    choices: { ...functionChoices(), function_id: "f", venues: ["Blue House"] },
  }],
};
const free: BookingList = {
  covered: [], links: [], review: "fixture", availability: { f: { "Blue House": { kind: "available" } } },
};
const holdable: BookingList = { ...free, actions: { f: "hold" } };
const reservedPeriod = { start: "2027-02-12T12:30:00Z", end: "2027-02-12T14:30:00Z" };
const reviewedHold = {
  action: "hold" as const, proof: "verified", customer: "Sample", converts: true, reopens: false,
  periods: [{ ...reservedPeriod, venues: ["Blue House"], functions: [{ id: "f", name: "Reception", guests: 0 }] }],
};
const heldHere: BookingList = {
  covered: ["f"], links: [], review: "fresh", actions: { f: "release_hold" },
  availability: { f: { "Blue House": { kind: "held_here", holder: "Tejas", ...reservedPeriod } } },
};

it.each(["held", "confirmed"])("keeps an earlier fully covered open inquiry editable without silent conversion (%s)", async (status) => {
  const confirmed = status === "confirmed";
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  vi.mocked(readLinks).mockResolvedValue(confirmed ? { ...heldHere, fullyCovered: true, actions: {},
    availability: { f: { "Blue House": { kind: "booked", bookingId: "35" } } },
  } : { ...heldHere, fullyCovered: true });
  render(<EventPage />);
  await screen.findByText(/This inquiry and its follow-ups are still open/);
  screen.getByText("Add function");
  screen.getByText(/^Call Sample/);
  expect(screen.queryByText(/Review conversion|Confirm conversion/)).toBeNull();
  if (confirmed) {
    expect(screen.queryByText("Release hold")).toBeNull();
    expect(screen.getByRole("link", { name: /View booking/ }).getAttribute("href")).toBe(location.origin + "/protected/booking/35");
  } else screen.getByText("Release hold");
});

it("connects the saved function to its own reviewed hold and updates the card on success", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(scheduled).mockResolvedValue({ ...scheduled, revision: 2, stage: "converted" });
  vi.mocked(readLinks).mockResolvedValueOnce(holdable).mockResolvedValue(heldHere);
  vi.mocked(bookingRequest).mockResolvedValueOnce(reviewedHold).mockResolvedValueOnce({ revision: 2 });
  render(<EventPage />);
  await userEvent.click(await screen.findByText("Hold date"));
  await screen.findByText("Reception · Blue House");
  expect(bookingRequest).toHaveBeenCalledTimes(1);
  expect(vi.mocked(bookingRequest).mock.calls[0][1]).toEqual({
    action: "review_hold", event_id: scheduled.id, revision: 1, function_id: "f", fill: {},
  });
  await userEvent.click(screen.getByText("Confirm hold"));
  await screen.findByText("Held for this event by Tejas");
  screen.getByText("Release hold");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(vi.mocked(bookingRequest).mock.calls[1][1]).toMatchObject({
    action: "hold", event_id: scheduled.id, revision: 1, function_id: "f", proof: reviewedHold.proof,
  });
});

it("withdraws an open release on return when another rep confirmed in Booking", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  vi.mocked(readLinks).mockResolvedValueOnce(heldHere).mockResolvedValue({
    ...free, actions: {}, review: "confirmed", availability: { f: { "Blue House": { kind: "booked", bookingId: "35" } } },
  });
  vi.mocked(bookingRequest).mockResolvedValueOnce({ ...reviewedHold, action: "release_hold", converts: false });
  const { rerender } = render(<EventPage />);
  await userEvent.click(await screen.findByText("Release hold"));
  await screen.findByText("Reception · Blue House");
  session.listVersion++;
  rerender(<EventPage />);
  await screen.findByText("Booked");
  const modal = within(screen.getByRole("dialog"));
  expect(modal.queryByText("Release hold")).toBeNull();
  expect(modal.queryByText("Keep hold")).toBeNull();
  await userEvent.click(modal.getByText("Back to event"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await screen.findByText("Booked");
  expect(bookingRequest).toHaveBeenCalledTimes(1);
});

it("withdraws availability offline, then rechecks on reconnect without disturbing an open draft", async () => {
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  const pending = Promise.withResolvers<BookingList>();
  vi.mocked(readLinks).mockResolvedValueOnce(free).mockReturnValueOnce(pending.promise);
  render(<EventPage />);
  await screen.findByText("Available");
  await userEvent.type(screen.getByRole("textbox"), "Unsaved note");
  act(() => { window.dispatchEvent(new Event("offline")); });
  expect(screen.queryByText("Available")).toBeNull();
  screen.getByText(/Reconnect to check availability/);
  act(() => { window.dispatchEvent(new Event("online")); });
  within(screen.getByRole("region", { name: "Functions" })).getByRole("status", { name: "Loading" });
  expect(screen.queryByText("Available")).toBeNull();
  await act(async () => pending.resolve({
    ...free, availability: { f: { "Blue House": { kind: "booked", bookingId: "8" } } },
  }));
  screen.getByText("Booked");
  screen.getByDisplayValue("Unsaved note");
  expect(bookingRequest).not.toHaveBeenCalled();
  expect(getEvent).toHaveBeenCalledOnce();
});

it("rechecks live availability on return and drops a late response on the same event revision", async () => {
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  const pending = Promise.withResolvers<BookingList>();
  const latest = Promise.withResolvers<BookingList>();
  vi.mocked(readLinks).mockResolvedValueOnce(free).mockReturnValueOnce(pending.promise)
    .mockReturnValueOnce(latest.promise);
  const { rerender } = render(<EventPage />);
  await screen.findByText("Available");
  await userEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  await userEvent.click(screen.getByRole("tab", { name: "Event details" }));
  await within(screen.getByRole("region", { name: "Functions" })).findByRole("status", { name: "Loading" });
  expect(screen.queryByText("Available")).toBeNull();
  session.listVersion++;
  rerender(<EventPage />);
  await waitFor(() => expect(readLinks).toHaveBeenCalledTimes(3));
  expect(vi.mocked(readLinks).mock.calls[1][3].aborted).toBe(true);
  await act(async () => latest.resolve({
    ...free, availability: { f: { "Blue House": { kind: "booked", bookingId: "7" } } },
  }));
  await act(async () => pending.resolve(free));
  expect(screen.queryByText("Available")).toBeNull();
  expect(screen.getByRole("link", { name: /View booking/ }).getAttribute("href")).toBe(location.origin + "/protected/booking/7");
  expect(bookingRequest).not.toHaveBeenCalled();
});

it("fails closed on a failed staff return and offers an independent availability retry without a write", async () => {
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  const pending = Promise.withResolvers<BookingList>();
  vi.mocked(readLinks).mockResolvedValueOnce(free).mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(free).mockRejectedValueOnce(Error("offline"));
  const page = (visible: boolean) => <ModalVisibility.Provider value={visible}><EventPage /></ModalVisibility.Provider>;
  const { rerender } = render(page(true));
  await screen.findByText("Available");
  rerender(page(false));
  expect(screen.queryByText("Available")).toBeNull();
  rerender(page(true));
  await waitFor(() => expect(readLinks).toHaveBeenCalledTimes(2));
  await act(async () => pending.resolve({ ...free, availability: null }));
  screen.getByText("Couldn’t check availability.");
  expect(screen.queryByText(/Hold date|Release hold/)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Refresh availability" }));
  await screen.findByText("Available");
  await userEvent.click(screen.getByRole("button", { name: "Refresh availability" }));
  await screen.findByText("Couldn’t check Booking.");
  expect(screen.queryByText("Available")).toBeNull();
  expect(screen.queryByText(/Hold date|Release hold/)).toBeNull();
  vi.mocked(readLinks).mockResolvedValueOnce(free);
  await userEvent.click(screen.getByRole("button", { name: "Refresh availability" }));
  await screen.findByText("Available");
  expect(getEvent).toHaveBeenCalledTimes(3);
  expect(bookingRequest).not.toHaveBeenCalled();
});

const morningVisit = {
  id: crypto.randomUUID(),
  version: 1,
  note: "Meet by the garden",
  scheduled_at: "2026-12-17T11:17:00+05:30",
  scheduler: { display_name: "Demo rep" },
};
const eveningVisit = {
  ...morningVisit,
  id: crypto.randomUUID(),
  note: "Meet the planner",
  scheduled_at: "2026-12-17T17:23:00+05:30",
};

it("opens the exact visit from Today without opening a form and tabs to its own controls", async () => {
  stubDialog();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute("role") === "tabpanel") return new DOMRect(0, 112, 320, 444);
    if (this.tagName === "ARTICLE") return new DOMRect(0, this.textContent?.includes(eveningVisit.note) ? 880 : 640, 280, 200);
    return new DOMRect();
  });
  const user = userEvent.setup();
  const post = vi.fn();
  vi.stubGlobal("fetch", post);
  vi.mocked(getEvent).mockResolvedValue(record);
  vi.mocked(readAppointments).mockResolvedValue([morningVisit, eveningVisit]);
  router.query.appointment = eveningVisit.id;
  render(<EventPage />);
  await screen.findByText(eveningVisit.note);
  const selected = screen.getByRole("article", { name: /Selected visit.*5:23 pm/ });
  expect(document.activeElement).toBe(selected);
  const panel = screen.getByRole("tabpanel", { name: "Event details" });
  const top = selected.getBoundingClientRect().top - panel.scrollTop;
  expect(top).toBeGreaterThanOrEqual(panel.getBoundingClientRect().top);
  expect(top + selected.getBoundingClientRect().height).toBeLessThan(panel.getBoundingClientRect().bottom);
  expect(screen.getAllByRole("article")[0].getBoundingClientRect().bottom - panel.scrollTop)
    .toBeLessThan(panel.getBoundingClientRect().top);
  expect(selected.getAttribute("aria-current")).toBe("true");
  expect(within(selected).getByText(eveningVisit.note)).toBeTruthy();
  expect(screen.getByText(morningVisit.note).closest("article")?.hasAttribute("aria-current")).toBe(false);
  await user.keyboard("{Enter}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.tab();
  expect(document.activeElement).toBe(within(selected).getByRole("button", { name: "Edit visit" }));
  await user.keyboard("{Enter}");
  expect(screen.getByDisplayValue("17:23")).toBeTruthy();
  // A plan's note shows on its card; the edit sheet changes only the time.
  expect(within(screen.getByRole("dialog")).queryByRole("textbox")).toBeNull();
  await user.click(screen.getByLabelText("Close"));
  await user.tab();
  expect(document.activeElement).toBe(within(selected).getByRole("button", { name: "Mark complete" }));
  expect(post).not.toHaveBeenCalled();
});

it.each(["replaced", "removed", "action", "moved", "progress"])(
  "respects focus when a late event revision refreshes the selected visit (%s)",
  async (scenario) => {
    const revision = Promise.withResolvers<number>();
    const plans = Promise.withResolvers<Awaited<ReturnType<typeof readAppointments>>>();
    vi.mocked(readEventRevision).mockReturnValueOnce(revision.promise);
    vi.mocked(getEvent).mockResolvedValueOnce(record).mockResolvedValue({ ...record, revision: 2 });
    vi.mocked(readAppointments).mockResolvedValueOnce([eveningVisit]).mockReturnValueOnce(plans.promise);
    router.query.appointment = eveningVisit.id;
    render(<EventPage />);
    const original = await screen.findByRole("article", { name: /Selected visit/ });
    expect(document.activeElement).toBe(original);
    if (scenario === "action") within(original).getByText("Edit visit").focus();

    await act(async () => revision.resolve(2));
    const visits = screen.getByRole("heading", { name: /^Site visits/ }).closest("section")!;
    await within(visits).findByRole("status", { name: "Loading" });
    expect(original.isConnected).toBe(false);
    const panel = screen.getByRole("tabpanel", { name: "Event details" });
    panel.scrollTop = 0;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, this.tagName === "ARTICLE" ? 600 : 0, 320, 300);
    });
    const progress = screen.getByRole("tab", { name: "Progress updates" });
    if (scenario === "progress") await userEvent.click(progress);
    if (scenario === "moved") {
      progress.focus();
      progress.blur();
    }
    await act(async () => plans.resolve(scenario === "removed" ? [morningVisit] : [morningVisit, eveningVisit]));
    if (scenario === "removed") {
      expect(document.activeElement).toBe(screen.getByText(/no longer scheduled/));
      expect(screen.getByRole("article").hasAttribute("aria-current")).toBe(false);
    } else if (scenario === "replaced") {
      expect(document.activeElement).toBe(screen.getByRole("article", { name: /Selected visit.*5:23 pm/ }));
      expect(panel.scrollTop).toBe(596);
    } else {
      expect(document.activeElement).toBe(scenario === "progress" ? progress : document.body);
      expect(panel.scrollTop).toBe(0);
    }
  },
);

it("reveals the visit read error, retries the same ID and leaves later interactions alone", async () => {
  const moved = { ...eveningVisit, scheduled_at: morningVisit.scheduled_at, version: 2 };
  vi.mocked(getEvent).mockResolvedValue(record);
  vi.mocked(readAppointments)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue([morningVisit, moved]);
  router.query.appointment = moved.id;
  render(<EventPage />);
  const failure = await screen.findByRole("alert");
  expect(failure).toBe(document.activeElement);
  expect(screen.queryByText(/no longer scheduled/)).toBeNull();
  await userEvent.click(within(failure).getByRole("button", { name: "Try again" }));
  const card = await screen.findByRole("article", { name: /Selected visit.*11:17 am/ });
  expect(document.activeElement).toBe(card);
  expect(within(card).getByText(moved.note)).toBeTruthy();
  await userEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  const details = screen.getByRole("tab", { name: "Event details" });
  await userEvent.click(details);
  await screen.findByText(moved.note);
  expect(readAppointments).toHaveBeenCalledTimes(3);
  expect(document.activeElement).toBe(details);
});

it.each(["new_inquiry", "lost", "converted"])("shows a stale visit link without acting on a sibling (%s)", async (stage) => {
  const post = vi.fn();
  vi.stubGlobal("fetch", post);
  vi.mocked(getEvent).mockResolvedValue({ ...record, stage });
  vi.mocked(readAppointments).mockResolvedValue([morningVisit]);
  router.query.appointment = eveningVisit.id;
  render(<EventPage />);
  const notice = await screen.findByText(/no longer scheduled/);
  expect(document.activeElement).toBe(notice);
  if (stage === "new_inquiry") expect(screen.getByRole("article").hasAttribute("aria-current")).toBe(false);
  else expect(screen.queryByRole("article")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("confirms completion of the selected visit without announcing it as missing", async () => {
  stubDialog();
  const post = vi.fn().mockResolvedValue(Response.json({ appointment_id: eveningVisit.id }));
  vi.stubGlobal("fetch", post);
  vi.mocked(getEvent).mockResolvedValueOnce(record).mockResolvedValue({ ...record, revision: 2 });
  vi.mocked(readAppointments).mockResolvedValueOnce([morningVisit, eveningVisit]).mockResolvedValue([morningVisit]);
  router.query.appointment = eveningVisit.id;
  render(<EventPage />);
  const selected = await screen.findByRole("article", { name: /Selected visit/ });
  expect(post).not.toHaveBeenCalled();
  await userEvent.click(within(selected).getByText("Mark complete"));
  await userEvent.click(within(screen.getByRole("dialog")).getByText("Mark complete"));
  await screen.findByText("Visit completed");
  await waitFor(() => expect(screen.queryByText(eveningVisit.note)).toBeNull());
  await screen.findByText(morningVisit.note);
  expect(screen.getByRole("article").hasAttribute("aria-current")).toBe(false);
  expect(screen.queryByText(/no longer scheduled/)).toBeNull();
  expect(post).toHaveBeenCalledOnce();
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({ operation: "complete", appointment_id: eveningVisit.id });
});

it.each(["lost", "converted"])("does not announce a missing visit after locally closing the event as %s", async (stage) => {
  stubDialog();
  router.query.appointment = eveningVisit.id;
  const initial = stage === "converted" ? scheduled : record;
  vi.mocked(getEvent).mockResolvedValueOnce(initial).mockResolvedValue({ ...initial, revision: 2, stage });
  vi.mocked(readAppointments).mockResolvedValueOnce([eveningVisit]).mockResolvedValue([]);
  if (stage === "converted") {
    vi.mocked(readLinks).mockResolvedValueOnce(holdable).mockResolvedValue(heldHere);
    vi.mocked(bookingRequest).mockResolvedValueOnce(reviewedHold).mockResolvedValue({ revision: 2 });
  } else {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ id: "saved" })));
  }
  render(<EventPage />);
  await screen.findByText(eveningVisit.note);
  if (stage === "converted") {
    await userEvent.click(await screen.findByText("Hold date"));
    const form = within(screen.getByRole("dialog"));
    await form.findByText("Reception · Blue House");
    form.getByText(/will convert the event and close/);
    await userEvent.click(form.getByText("Confirm hold"));
  } else {
    await userEvent.click(screen.getByRole("button", { name: "New" }));
    await userEvent.click(screen.getByText("No response"));
    await userEvent.click(screen.getByText("Mark as lost"));
    await screen.findByText("Marked as lost");
  }
  await screen.findByText("No visits");
  expect(screen.queryByText(/no longer scheduled/)).toBeNull();
});

it.each([false, true])("restores the selected card after a staff check replaces it (editing %s)", async (editing) => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValue(record);
  vi.mocked(readAppointments).mockResolvedValue([morningVisit, eveningVisit]);
  router.query.appointment = eveningVisit.id;
  const page = (visible: boolean) => <ModalVisibility.Provider value={visible}><EventPage /></ModalVisibility.Provider>;
  const view = render(page(true));
  const original = await screen.findByRole("article", { name: /Selected visit/ });
  if (editing) {
    await userEvent.click(within(original).getByText("Edit visit"));
    within(screen.getByRole("dialog")).getByLabelText("Planned time").focus();
  }
  view.rerender(page(false));
  // The private host detaches during verification, which drops DOM focus.
  (document.activeElement as HTMLElement).blur();
  session.listVersion++;
  view.rerender(page(true));
  const replacement = await screen.findByRole("article", { name: /Selected visit/ });
  expect(original.isConnected).toBe(false);
  if (editing) {
    const dialog = await screen.findByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
    await userEvent.click(within(dialog).getByLabelText("Close"));
  }
  expect(document.activeElement).toBe(replacement);
});

it("keeps the selected visit's draft and pending save on Back during staff verification", async () => {
  stubDialog();
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  const save = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(save.promise));
  vi.mocked(getEvent).mockResolvedValue(record);
  vi.mocked(readAppointments).mockResolvedValue([eveningVisit]);
  router.query.appointment = eveningVisit.id;
  const page = (visible: boolean) => <ModalVisibility.Provider value={visible}><EventPage /></ModalVisibility.Provider>;
  const view = render(page(true));
  const back = () => router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm" });
  await userEvent.click(await screen.findByText("Mark complete"));
  const form = within(screen.getByRole("dialog"));
  fireEvent.change(form.getByLabelText("Visit date"), { target: { value: "2025-12-10" } });
  const check = () => {
    view.rerender(page(false));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(back()).toBe(false);
    view.rerender(page(true));
    expect(screen.getByDisplayValue("2025-12-10")).toBeTruthy();
  };
  check();
  await userEvent.click(form.getByText("Mark complete"));
  await form.findByText("Saving…");
  check();
  expect(forward).toHaveBeenCalledTimes(2);
  await act(async () => save.resolve(Response.json({ kind: "invalid" }, { status: 400 })));
  await form.findByRole("alert");
  act(() => { expect(back()).toBe(false); });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(back()).toBe(true);
});

it.each(["original", "copied"])("uses the safe Today return for an %s visit link", async (kind) => {
  const today = { key: "today", url: location.origin + "/crm" };
  const previous = kind === "original" ? today : { key: "intervening", url: location.origin + "/crm/events" };
  vi.stubGlobal("navigation", { currentEntry: { index: 1 }, entries: () => [previous] });
  rememberTodayVisit(
    { staffId: session.staff.id, eventId: record.id, appointmentId: eveningVisit.id, offset: 120 },
    { browserKey: today.key },
  );
  router.query.appointment = eveningVisit.id;
  vi.mocked(getEvent).mockResolvedValue(record);
  vi.mocked(readAppointments).mockResolvedValue([eveningVisit]);
  render(<EventPage />);
  await screen.findByText(eveningVisit.note);
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  if (kind === "original") {
    expect(router.back).toHaveBeenCalledOnce();
    expect(router.replace).not.toHaveBeenCalled();
  } else {
    expect(router.replace).toHaveBeenCalledWith("/crm");
    expect(router.back).not.toHaveBeenCalled();
  }
});

it.each([
  ["today", "not-an-id"],
  ["today", [eveningVisit.id, morningVisit.id]],
  ["events", eveningVisit.id],
  ["", eveningVisit.id],
] as const)("ignores invalid or unrelated appointment links from %s (%s)", async (from, value) => {
  vi.mocked(getEvent).mockResolvedValue(record);
  vi.mocked(readAppointments).mockResolvedValue([eveningVisit]);
  router.query.from = from;
  router.query.appointment = typeof value === "string" ? value : [...value];
  render(<EventPage />);
  await screen.findByText(eveningVisit.note);
  expect(screen.getByRole("article").hasAttribute("aria-current")).toBe(false);
  expect(screen.queryByText(/no longer scheduled/)).toBeNull();
  expect(document.activeElement).toBe(document.body);
});

it.each([true,false])("consumes a saved event once, offering a reminder only on creation (%s)", async prompt => {
 stubDialog();
 vi.mocked(getEvent).mockResolvedValue(record);
 const handoff: React.MutableRefObject<{id:string;prompt:boolean}|undefined>={current:{id:record.id,prompt}};
 const page=<SaveHandoff.Provider value={handoff}><EventPage/></SaveHandoff.Provider>;
 const view=render(page);
 await screen.findByText("Event saved");
 expect(!!screen.queryByText("New reminder")).toBe(prompt);
 if(prompt)await userEvent.click(screen.getByText("Cancel"));
 expect(handoff.current).toBeUndefined();
 view.unmount();
 render(page);
 await screen.findByText("Add reminder");
 expect(screen.queryByText("New reminder")).toBeNull();
 expect(screen.queryByText("Event saved")).toBeNull();
});

function unloadBlocked() {
  return !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}

it("refreshes only the read after a committed edit and a failed reload", async () => {
  stubDialog();
  const event = { ...record, contacts: [{ ...record.contacts[0], id: router.query.id }] };
  const retry = Promise.withResolvers<EventRecord>();
  vi.mocked(getEvent)
    .mockResolvedValueOnce(event)
    .mockRejectedValueOnce(Error("offline"))
    .mockReturnValueOnce(retry.promise);
  const post = vi.fn().mockResolvedValue(Response.json({ revision: 2 }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.click(await screen.findByRole("button", { name: "Edit contacts" }));
  await userEvent.click(screen.getByRole("button", { name: "Edit Sample" }));
  const name = screen.getByLabelText("Full name");
  await userEvent.clear(name);
  await userEvent.type(name, "Revised");
  await userEvent.click(screen.getByText("Save"));
  await screen.findByText(/Changes saved. Couldn’t refresh/);
  expect(document.activeElement).toBe(screen.getByRole("alert"));
  expect(unloadBlocked()).toBe(false);
  expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("Refreshing event…");
  expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
  await act(async () =>
    retry.resolve({
      ...event,
      revision: 2,
      contacts: [
        {
          ...event.contacts[0],
          person: { ...event.contacts[0].person, full_name: "Revised", phone_e164: "+919876543211" },
        },
      ],
    }),
  );
  await screen.findByRole("heading", { name: "Revised" });
  expect(screen.getByRole("link", { name: "Call Revised" }).getAttribute("href")).toBe("tel:+919876543211");
  expect(post).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit contacts" }));
  expect(getEvent).toHaveBeenCalledTimes(3);
});

it.each(["Reload event", "Back"])("keeps stale numbers hidden after a conflict and %s", async (exit) => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(record).mockRejectedValueOnce(Error("offline"));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 409 })));
  render(<EventPage />);
  await userEvent.click(await screen.findByLabelText("Edit contacts"));
  await userEvent.click(screen.getByLabelText("Edit Sample"));
  await userEvent.type(screen.getByLabelText("Full name"), " draft");
  await userEvent.click(screen.getByText("Save"));
  const reload = await screen.findByText("Reload event");
  expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
  if (exit === "Back") {
    for (const name of ["Edit contact", "Event contacts"]) {
      await userEvent.click(within(screen.getByRole("dialog", { name })).getByLabelText("Back"));
    }
  } else {
    await userEvent.click(reload);
  }
  await screen.findByText(/Couldn’t refresh/);
  expect(screen.queryByText(/Changes saved/)).toBeNull();
  expect(screen.queryByRole("link", { name: /Call/ })).toBeNull();
  expect(unloadBlocked()).toBe(false);
});

it("guards a pending contact save until timeout, then unwinds one dialog per Back", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  const back = () =>
    act(() => {
      expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
    });
  const post = vi.fn(
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(Error("timeout")))),
  );
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  const trigger = await screen.findByLabelText("Edit contacts");
  await userEvent.click(trigger);
  const edit = screen.getByLabelText("Edit Sample");
  await userEvent.click(edit);
  await userEvent.type(screen.getByLabelText("Full name"), " draft");
  expect(unloadBlocked()).toBe(true);
  vi.useFakeTimers();
  await act(async () => {
    fireEvent.click(screen.getByText("Save"));
  });
  back();
  expect(screen.getAllByRole("dialog")).toHaveLength(2);
  expect(unloadBlocked()).toBe(true);
  const { signal } = post.mock.calls[0][1];
  expect(signal.aborted).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(signal.aborted).toBe(true);
  expect(screen.getByDisplayValue("Sample draft")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Couldn’t confirm");
  back();
  expect(screen.getByRole("dialog", { name: "Event contacts" })).toBeTruthy();
  expect(document.activeElement).toBe(edit);
  expect(unloadBlocked()).toBe(false);
  back();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(forward).toHaveBeenCalledTimes(3);
});

const afterFollowUp = {
  ...record,
  revision: 3,
  notes: "Other rep confirmed the venue",
  follow_ups: [{ ...record.follow_ups[0], task: "Call after lunch" }],
};

it("does not return focus to a cancelled contact edit when the reminders refresh", async () => {
  stubDialog();
  vi.mocked(getEvent)
    .mockResolvedValueOnce(record)
    .mockResolvedValueOnce(afterFollowUp)
    .mockResolvedValueOnce(afterFollowUp);
  vi.mocked(listActiveStaff).mockResolvedValueOnce([
    { id: "second", display_name: "Demo One", active: true, auth_user_id: "other" },
  ]);
  render(<EventPage />);
  const trigger = await screen.findByLabelText("Edit contacts");
  await userEvent.click(trigger);
  await userEvent.click(within(screen.getByRole("dialog")).getByLabelText("Back"));
  expect(document.activeElement).toBe(trigger);
  await userEvent.click(screen.getByRole("button", { name: /^Call Sample/ }));
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(Response.json({revision:3})));
  fireEvent.change(await screen.findByLabelText("Task"), {target:{value:"Call after lunch"}});
  await userEvent.click(screen.getByRole("button",{name:"Save"}));
  await screen.findByText("Call after lunch");
  expect(document.activeElement).not.toBe(trigger);
});

async function editFollowUp() {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  vi.mocked(listActiveStaff).mockResolvedValueOnce([
    { id: "second", display_name: "Demo One", active: true, auth_user_id: "other" },
  ]);
  const post = vi.fn().mockResolvedValueOnce(Response.json({ revision: 2 }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.click(await screen.findByRole("button", { name: /^Call Sample/ }));
  fireEvent.change(await screen.findByLabelText("Task"),{target:{value:"Call after lunch"}});
  return post;
}

async function completeFollowUp() {
  stubDialog();
  const first = { ...record.follow_ups[0], id: "first", task: "Send confirmation" };
  const event = { ...record, follow_ups: [first, ...afterFollowUp.follow_ups] };
  const refresh = Promise.withResolvers<EventRecord>();
  vi.mocked(getEvent)
    .mockResolvedValueOnce(event)
    .mockReturnValueOnce(refresh.promise);
  vi.mocked(listActiveStaff).mockResolvedValueOnce([
    { id: "second", display_name: "Demo One", active: true, auth_user_id: "other" },
  ]);
  const post = vi.fn().mockResolvedValueOnce(Response.json({ revision: 3 }));
  vi.stubGlobal("fetch", post);
  const page = (visible: boolean) => (
    <ModalVisibility.Provider value={visible}><EventPage /></ModalVisibility.Provider>
  );
  const view = render(page(true));
  await userEvent.click(await screen.findByLabelText("Complete Send confirmation"));
  await screen.findByText("Refreshing event…");
  const remaining = screen.getByRole("button", { name: /^Call after lunch/ });
  expect(remaining).toHaveProperty("disabled", true);
  return { post, refresh, remaining, show: (visible: boolean) => view.rerender(page(visible)) };
}

it.each([false, true])("waits for both event reads after completion and a staff check (moved focus: %s)", async (moved) => {
  const { post, refresh, remaining, show } = await completeFollowUp();
  const verified = Promise.withResolvers<EventRecord>();
  vi.mocked(getEvent).mockReturnValueOnce(verified.promise);
  show(false);
  await act(async () => refresh.resolve(afterFollowUp));
  const focus = vi.spyOn(remaining, "focus");
  session.listVersion++;
  show(true);
  await screen.findByText("Refreshing event…");
  // Browsers blur a button when it is disabled again. jsdom keeps it focused.
  expect(focus).not.toHaveBeenCalled();
  const back = screen.getByRole("button", { name: "Back" });
  if (moved) back.focus();
  await act(async () => verified.resolve(afterFollowUp));
  expect(remaining).toHaveProperty("disabled", false);
  expect(document.activeElement).toBe(moved ? back : remaining);
  expect(post).toHaveBeenCalledOnce();
});

it("focuses a failed event read, then the surviving reminder after retry without another write", async () => {
  const { post, refresh, remaining } = await completeFollowUp();
  vi.mocked(getEvent).mockResolvedValueOnce(afterFollowUp);
  await act(async () => refresh.reject(Error("offline")));
  expect(document.activeElement).toBe(screen.getByRole("alert"));
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(document.activeElement).toBe(remaining));
  expect(post).toHaveBeenCalledOnce();
});

it("waits for the follow-up refresh before editing notes and saves against the latest revision", async () => {
  const post = await editFollowUp();
  const refresh = Promise.withResolvers<EventRecord>();
  vi.mocked(getEvent).mockReturnValueOnce(refresh.promise);
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Refreshing event…");
  expect(screen.getByLabelText("Edit Reception, function 1").hasAttribute("disabled")).toBe(true);
  expect(post).toHaveBeenCalledWith("/api/crm/follow-ups", expect.objectContaining({ method: "POST" }));
  expect(screen.getByRole("textbox", { name: "Notes" }).hasAttribute("disabled")).toBe(true);

  await act(async () => refresh.resolve(afterFollowUp));
  expect(screen.getByLabelText("Edit Reception, function 1").hasAttribute("disabled")).toBe(false);
  await userEvent.click(screen.getByRole("textbox", { name: "Notes" }));
  const notes = screen.getByLabelText("Notes");
  expect(notes).toBe(screen.getByDisplayValue(afterFollowUp.notes));
  await userEvent.type(notes, " today");
  post.mockResolvedValueOnce(Response.json({ revision: 4 }));
  await userEvent.tab();
  await screen.findByText("Saved");
  expect(post).toHaveBeenNthCalledWith(2, "/api/crm/notes", expect.objectContaining({ method: "POST" }));
  expect(JSON.parse(post.mock.calls[1][1].body)).toEqual({
    id: record.id,
    revision: afterFollowUp.revision,
    notes: afterFollowUp.notes + " today",
  });
});

it("rechecks access and retries only the event read after a follow-up refresh is denied", async () => {
  const post = await editFollowUp();
  session.recheck.mockResolvedValue(true);
  vi.mocked(getEvent).mockRejectedValueOnce({ code: "42501" }).mockResolvedValueOnce(afterFollowUp);
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t refresh");
  expect(session.recheck).toHaveBeenCalledOnce();
  expect(screen.getByRole("textbox", { name: "Notes" }).hasAttribute("disabled")).toBe(true);
  expect(getEvent).toHaveBeenCalledTimes(2);
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("Call after lunch");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(getEvent).toHaveBeenCalledTimes(3);
  expect(post).toHaveBeenCalledOnce();
});

function visitEventFromList(destination: "original" | "copy") {
  router.query.from = "events";
  const entries = [
    { key: "list", url: location.origin + "/crm/events" },
    { key: "original" },
    { key: "today", url: location.origin + "/crm" },
    { key: "copy" },
  ];
  const navigation = { currentEntry: { index: 0, ...entries[0] }, entries: () => entries };
  vi.stubGlobal("navigation", navigation);
  rememberPosition({ staffId: "rep", id: record.id, top: 80, offset: 0, month: "pending" });
  const index = entries.findIndex((entry) => entry.key === destination);
  navigation.currentEntry = { index, ...entries[index] };
}

it("treats a copied event after Today like a fresh link and still guards unsaved notes", async () => {
  visitEventFromList("copy");
  await edit("Another rep");
  await userEvent.tab();
  await screen.findByText("Another rep");
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm", confirm);
  const back = screen.getByRole("button", { name: "Back" });
  await userEvent.click(back);
  expect(router.back).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("My draft")).toBeTruthy();
  await userEvent.click(back);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(router.replace).toHaveBeenCalledWith("/crm/events");
});

it("waits for the notes save before navigating back to the original Events list", async () => {
  visitEventFromList("original");
  vi.mocked(getEvent).mockResolvedValue(record);
  const result = Promise.withResolvers<Response>();
  const post = vi.fn().mockReturnValue(result.promise);
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.type(await screen.findByLabelText("Notes"), "Garden entrance");
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.back).not.toHaveBeenCalled();
  await act(async () => result.resolve(Response.json({ revision: 2 })));
  await waitFor(() => expect(router.back).toHaveBeenCalledOnce());
  expect(post).toHaveBeenCalledOnce();
});

it("asks once before discarding notes on Back to Events", async () => {
  visitEventFromList("original");
  await edit("Another rep");
  await userEvent.tab();
  await screen.findByText("Another rep");
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  router.back.mockImplementation(() => router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" }));
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.back).toHaveBeenCalledOnce();
  expect(router.replace).not.toHaveBeenCalled();
  expect(confirm).toHaveBeenCalledOnce();
});

it("moves completed days into Past across midnight in India without another list request", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-17T18:29:50Z"));
  vi.mocked(listTimeline).mockResolvedValue([
    {
      ...record,
      estimatePaise: null,
      visit: null,
      ownerPhotoUrl: null,
      functions: [{ name: "Wedding", position: 1, event_date: "2026-12-17" }],
    },
  ]);
  await act(async () => {
    render(<Workspace tab="events" />, { wrapper: EventsView });
  });
  expect(screen.getByText("December 2026")).toBeTruthy();
  act(() => {
    vi.advanceTimersByTime(30000);
  });
  expect(screen.getByText("Past · December 2026")).toBeTruthy();
  expect(listTimeline).toHaveBeenCalledOnce();
});

it("restores a searched row once, without refocusing it when search clears", async () => {
  stubDialog();
  const event = { ...record, estimatePaise: null, visit: { completed: 2, scheduled: false }, ownerPhotoUrl: null };
  vi.mocked(listTimeline).mockResolvedValue([event, { ...event, id: "another" }]);
  vi.mocked(listSearchContacts).mockResolvedValue([
    {
      id: "secondary",
      event_id: record.id,
      is_primary: false,
      person: { full_name: "Family Contact", phone_e164: "+919123456780" },
    },
  ]);
  const list = <Workspace tab="events" />;
  const view = render(list, { wrapper: EventsView });
  await userEvent.type(await screen.findByRole("searchbox"), "FAmi");
  const row = await screen.findByRole("link", { name: /Family Contact/ });
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(within(row).getByText("2 visits")).toBeTruthy();
  expect(row.getAttribute("href")).toBe("/crm/event?id=" + record.id + "&from=events");
  row.addEventListener("click", (event) => event.preventDefault());
  await userEvent.click(row);
  view.rerender(<div>Details</div>);
  view.rerender(list);
  expect(await screen.findByRole("link", { name: /Family Contact/ })).toBe(document.activeElement);
  expect(screen.getByDisplayValue("FAmi")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(await screen.findAllByRole("link")).toHaveLength(2);
  expect(document.activeElement).toBe(screen.getByRole("searchbox"));
});

it("refreshes on search and retries the timeline and contacts as one result", async () => {
  stubDialog();
  const event = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
  const added = { ...event, id: "added" };
  vi.mocked(listTimeline).mockResolvedValueOnce([event]).mockResolvedValue([event, added]);
  vi.mocked(listSearchContacts)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValue([
      {
        id: "a",
        event_id: event.id,
        is_primary: true,
        person: { full_name: "New name", phone_e164: "+919123456780" },
      },
      {
        id: "b",
        event_id: added.id,
        is_primary: true,
        person: { full_name: "New event", phone_e164: "+919123456780" },
      },
    ]);
  render(<Workspace tab="events" />, { wrapper: EventsView });
  await screen.findByText("Sample");
  await userEvent.type(screen.getByRole("searchbox"), "new");
  await userEvent.click(await screen.findByText("Try again"));
  await screen.findByText("New name");
  expect(screen.getByText("New event")).toBeTruthy();
  expect(screen.getByText("2 matching events")).toBeTruthy();
  expect(screen.queryByText("Sample")).toBeNull();
  expect(listTimeline).toHaveBeenCalledTimes(3);
  expect(listSearchContacts).toHaveBeenCalledTimes(2);
});

it("clearing before a delayed return finishes keeps focus in the search field", async () => {
  stubDialog();
  const event = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
  vi.mocked(listTimeline).mockResolvedValue([event]);
  vi.mocked(listSearchContacts)
    .mockResolvedValueOnce([
      {
        id: "a",
        event_id: event.id,
        is_primary: true,
        person: event.contacts[0].person,
      },
    ])
    .mockReturnValueOnce(new Promise(() => {}));
  const list = <Workspace tab="events" />;
  const view = render(list, { wrapper: EventsView });
  await userEvent.type(screen.getByRole("searchbox"), "Sample");
  await screen.findByText("1 matching event");
  rememberPosition({ staffId: "rep", id: record.id, top: 400, offset: 50, month: "pending" });
  view.rerender(<div>Details</div>);
  view.rerender(list);
  await screen.findAllByRole("status", { name: "Loading" });
  await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
  await screen.findByText("Sample");
  expect(document.activeElement).toBe(screen.getByRole("searchbox"));
  expect(sessionStorage.getItem("crm-events-position")).toBeNull();
});

it("keeps a search reset available if the last event disappears while typing", async () => {
  session.recheck.mockResolvedValue(true);
  vi.mocked(listTimeline).mockResolvedValueOnce([{
    ...record, ownerPhotoUrl: null, visit: null, estimatePaise: null,
    functions: [{ name: "Wedding", position: 1, event_date: null }],
  }]).mockResolvedValue([]);
  render(<Workspace tab="events" />, { wrapper: EventsView });
  await screen.findByText("Sample");
  await userEvent.type(screen.getByRole("searchbox"), "n");
  await screen.findByText("No matching events");
  expect(screen.queryByText("No events yet")).toBeNull();
  expect(listSearchContacts).not.toHaveBeenCalled();
  await userEvent.click(screen.getByText("Reset search"));
  await screen.findByText("No events yet");
});

const price = (paise: number) => ({ estimate_paise: paise, quote: plainQuote(paise) });
const details = () => within(screen.getByRole("dialog", { name: "Quote details" }));
async function enterQuote(value: string) {
  fireEvent.change(screen.getByLabelText("Quoted amount (₹)"), { target: { value } });
  expect(details().getByDisplayValue(value)).toBeTruthy();
  await userEvent.click(details().getByRole("button", { name: "Save" }));
}
async function expectQuote(amount: string) {
  expect(await screen.findByRole("button", { name: amount })).toBeTruthy();
  expect(screen.getByRole("button", { name: amount + " · GST unknown" })).toBeTruthy();
}

it("opens the saved quote from a sent preview and always rechecks after Cancel", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValue({ ...record, ...price(12500000) });
  const preview = { kind: "preview", amount: "₹1,25,000", terms: [], fingerprint: "a".repeat(64) };
  const post = vi.fn(async (_url: string, _request: RequestInit) => Response.json(preview));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  const open = await screen.findByRole("button", { name: "Mark quote as sent" });
  await userEvent.click(open);
  await userEvent.click(await screen.findByRole("button", { name: "Edit quote" }));
  const amount = details().getByLabelText("Quoted amount (₹)");
  expect((amount as HTMLInputElement).value).toBe("1,25,000");
  fireEvent.change(amount, { target: { value: "44" } });
  await userEvent.click(details().getByText("Cancel"));
  await userEvent.click(screen.getByText("Cancel"));
  await waitFor(() => expect(document.activeElement).toBe(open));
  await userEvent.click(open);
  await screen.findByRole("button", { name: "Edit quote" });
  expect(post.mock.calls.map(([, request]) => JSON.parse(String(request.body)).mode)).toEqual(["preview", "preview"]);
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await expectQuote("₹1,25,000");
});

it("refreshes saved pricing in place, recovering a failed read without repeating the write", async () => {
  stubDialog();
  vi.mocked(getEvent)
    .mockResolvedValueOnce(record)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ...record, ...price(12500000), revision: 2 });
  const post = vi.fn().mockResolvedValueOnce(Response.json({ revision: 2 }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.click(await screen.findByLabelText("Edit budget and quote"));
  await enterQuote("125000");
  await userEvent.click(screen.getByText("Done"));
  const reload = await screen.findByText("Try again");
  const trigger = screen.getByLabelText("Edit budget and quote");
  expect(document.activeElement).toBe(screen.getByRole("alert"));
  await userEvent.click(trigger);
  expect(screen.queryByRole("dialog")).toBeNull();
  await userEvent.click(reload);
  await expectQuote("₹1,25,000");
  expect(document.activeElement).toBe(trigger);
  expect(post).toHaveBeenCalledOnce();
  expect(router.replace).not.toHaveBeenCalled();
});

it("refreshes the event quote on verified return without replacing an open draft", async () => {
  stubDialog();
  vi.mocked(getEvent)
    .mockResolvedValueOnce(record)
    .mockResolvedValueOnce({ ...record, revision: 2, ...price(105) })
    .mockResolvedValueOnce({ ...record, revision: 3, ...price(500) });
  const view = render(<EventPage />);
  await screen.findByText("No quote yet");
  session.listVersion++;
  view.rerender(<EventPage />);
  await expectQuote("₹1.05");
  await userEvent.click(screen.getByRole("button", { name: "₹1.05" }));
  const input = details().getByLabelText("Quoted amount (₹)");
  await userEvent.clear(input);
  await userEvent.type(input, "20");
  session.listVersion++;
  view.rerender(<EventPage />);
  expect(screen.getByDisplayValue("20")).toBe(input);
  expect(getEvent).toHaveBeenCalledTimes(2);
  await userEvent.click(details().getByText("Cancel"));
  await userEvent.click(screen.getByText("Cancel"));
  await expectQuote("₹5");
});

it("bounds a stalled details refresh and allows retry", async () => {
  vi.mocked(getEvent)
    .mockResolvedValueOnce(record)
    .mockImplementationOnce(
      (_, __, signal) =>
        new Promise((_, reject) => signal!.addEventListener("abort", () => reject(Error("timeout")))),
    )
    .mockResolvedValueOnce({ ...record, revision: 2, ...price(100) });
  const view = render(<EventPage />);
  await screen.findByText("No quote yet");
  vi.useFakeTimers();
  session.listVersion++;
  view.rerender(<EventPage />);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  vi.useRealTimers();
  await userEvent.click(screen.getByText("Try again"));
  await expectQuote("₹1");
});

it("saves pricing against the refreshed follow-up revision without sending notes", async () => {
  const post = await editFollowUp();
  vi.mocked(getEvent)
    .mockResolvedValueOnce(afterFollowUp)
    .mockResolvedValueOnce({ ...afterFollowUp, ...price(105), revision: 4 });
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Call after lunch");
  await userEvent.click(screen.getByLabelText("Edit budget and quote"));
  await enterQuote("1.05");
  post.mockResolvedValueOnce(Response.json({ revision: 4 }));
  await userEvent.click(screen.getByText("Done"));
  await expectQuote("₹1.05");
  expect(JSON.parse(post.mock.calls[1][1].body)).toEqual({
    eventId: record.id,
    revision: afterFollowUp.revision,
    quote: plainQuote(105),
    budget_paise: 0,
  });
  expect(screen.getByDisplayValue(afterFollowUp.notes)).toBeTruthy();
  expect(screen.getByText("Call after lunch")).toBeTruthy();
});

async function editReception() {
  await userEvent.click(await screen.findByLabelText("Edit Reception, function 1"));
  const guests = screen.getByLabelText("Guests");
  await userEvent.clear(guests);
  await userEvent.type(guests, "120");
  await userEvent.click(screen.getByText("Save changes"));
}

it("keeps a notes draft tied to the notes seen before a function conflict and handles browser Back", async () => {
  stubDialog();
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  const fetch = await edit("Other rep");
  fetch.mockReset().mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ revision: 3 }));
  await userEvent.tab();
  await screen.findByText("Retry save");
  await editReception();
  await screen.findByText(/This event changed/);
  act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
  });
  expect(forward).toHaveBeenCalledOnce();
  expect(router.replace).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  await userEvent.click(screen.getByText("Reload event"));
  await screen.findByText("Other rep");
  expect(screen.getByDisplayValue("My draft")).toBeTruthy();
  await userEvent.click(screen.getByText("Retry save"));
  expect(screen.getByText(/Compare the saved notes/)).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(2);
  await userEvent.click(screen.getByText("Save my notes"));
  await screen.findByText("Saved");
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ id: record.id, revision: 2, notes: "My draft" });
});

it("shows a saved function change and carries an unrelated notes draft to its new revision", async () => {
  stubDialog();
  vi.mocked(getEvent)
    .mockResolvedValueOnce(record)
    .mockResolvedValueOnce({
      ...record,
      revision: 2,
      functions: [{ ...record.functions[0], guest_count: 120 }],
    });
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(Response.json({ revision: 2 }))
    .mockResolvedValueOnce(Response.json({ revision: 3 }));
  vi.stubGlobal("fetch", fetch);
  render(<EventPage />);
  await screen.findByLabelText("Notes");
  await userEvent.type(screen.getByRole("textbox"), "My draft");
  await editReception();
  await screen.findByText("120 guests");
  expect(screen.getByDisplayValue("My draft")).toBeTruthy();
  await userEvent.click(screen.getByText("Retry save"));
  await screen.findByText("Saved");
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({ id: record.id, revision: 2, notes: "My draft" });
});

it.each([
  [200, "42501"],
  [409, "PGRST301"],
  [200, "PGRST303"],
] as const)("rechecks access if the read after a %s write fails with %s", async (status, code) => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(record).mockRejectedValueOnce({ code });
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(status === 409 ? { kind: "stale" } : { revision: 2 }, { status }));
  vi.stubGlobal("fetch", fetch);
  render(<EventPage />);
  await editReception();
  if (status === 409) await userEvent.click(await screen.findByText("Reload event"));
  await waitFor(() => expect(session.recheck).toHaveBeenCalledOnce());
  expect(fetch).toHaveBeenCalledOnce();
});

it("retries only a failed read and preserves Undo across saved details refreshes", async () => {
  stubDialog();
  const haldi = {
    ...record.functions[0],
    id: crypto.randomUUID(),
    name: "Haldi",
    event_date: "2027-02-12",
    position: 2,
  };
  const initial = {
    ...record,
    ...price(19500005),
    functions: [{ ...record.functions[0], event_date: "2027-02-14", position: 1 }, haldi],
  };
  vi.mocked(getEvent)
    .mockResolvedValueOnce(initial)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce({ ...initial, revision: 2, functions: initial.functions.slice(0, 1) })
    .mockResolvedValueOnce({ ...initial, revision: 3 });
  const post = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ revision: 2 }))
    .mockResolvedValueOnce(Response.json({ revision: 3 }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.click(await screen.findByLabelText("Edit Haldi, function 1"));
  await userEvent.click(screen.getByText("Delete"));
  await userEvent.click(screen.getAllByRole("button", { name: "Delete" }).at(-1)!);
  await screen.findByText(/Saved. Reload/);
  await userEvent.click(screen.getByText("Reload event"));
  await screen.findByText("Reception · 14 Feb 2027");
  expect(screen.queryByText("Haldi")).toBeNull();
  await expectQuote("₹1,95,000.05");
  expect(post).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByText("Undo"));
  await screen.findByText("Haldi · 12–14 Feb 2027");
  expect(screen.getByLabelText("Edit Haldi, function 1")).toBeTruthy();
  expect(JSON.parse(post.mock.calls[1][1].body)).toEqual({
    action: "restore",
    eventId: record.id,
    functionId: haldi.id,
    revision: 2,
  });
  expect(post).toHaveBeenCalledTimes(2);
  await expectQuote("₹1,95,000.05");
  await userEvent.click(screen.getByLabelText("Edit budget and quote"));
  await userEvent.click(screen.getByRole("button", { name: /Quoted amount.*₹1,95,000.05/ }));
  await userEvent.clear(details().getByLabelText("Quoted amount (₹)"));
  await userEvent.type(details().getByLabelText("Quoted amount (₹)"), "0");
  await userEvent.click(details().getByText("Done"));
  post.mockResolvedValueOnce(Response.json({ revision: 4 }));
  vi.mocked(getEvent).mockResolvedValueOnce({ ...initial, revision: 4, ...price(0) });
  await userEvent.click(screen.getByText("Done"));
  await expectQuote("₹0");
  expect(screen.getByText("Budget").nextElementSibling?.textContent).toBe("₹0");
  expect(JSON.parse(post.mock.calls[2][1].body)).toMatchObject({ revision: 3, quote: plainQuote(0) });
  expect(screen.getByLabelText("Edit Haldi, function 1")).toBeTruthy();
});

it("refreshes the overview and visit history from the same read while leaving the reminder intact", async () => {
  stubDialog();
  const user = userEvent.setup();
  vi.mocked(getEvent).mockResolvedValueOnce(record).mockResolvedValueOnce({ ...record, revision: 2 });
  const visit = {
    id: crypto.randomUUID(),
    number: 1,
    recorder: { display_name: "Rep" },
    recorded_by: "rep",
    request_id: crypto.randomUUID(),
    visited_at: "2025-12-12T10:30:00Z",
    recorded_at: "2026-01-01T20:00:00Z",
    note: null,
  };
  vi.mocked(readVisits).mockResolvedValueOnce([]).mockResolvedValueOnce([visit]);
  const request = vi.fn().mockResolvedValue(Response.json({visit_id: visit.id}));
  vi.stubGlobal("fetch", request);
  render(<EventPage />);
  await screen.findByText("No visits");
  await user.click(screen.getByText("Log a visit"));
  const form = within(screen.getByRole("dialog"));
  fireEvent.change(form.getByLabelText("Visit date"), {target:{value:"2025-12-12"}});
  fireEvent.change(form.getByLabelText("Visit time"), {target:{value:"16:00"}});
  await user.click(form.getByRole("button", { name: "Log a visit" }));
  await screen.findByText("1 visit");
  expect(screen.getByText("Site visits · 1 completed")).toBeTruthy();
  expect(screen.getByText("Call Sample")).toBeTruthy();
  expect(readVisits).toHaveBeenCalledTimes(2);
  expect(getEvent).toHaveBeenCalledTimes(2);
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
    visited_at:"2025-12-12T16:00:00+05:30", note:null, event_id: record.id,
  });
});

it("reads another rep’s visit on returning from Progress without a focus change", async () => {
  const visit = {
    id: crypto.randomUUID(), number: 1, recorded_by: "other", request_id: crypto.randomUUID(),
    recorder: { display_name: "Demo One" }, visited_at: "2025-01-01T12:00:00Z",
    recorded_at: "2025-01-02T12:00:00Z", note: "Backdated",
  };
  vi.mocked(getEvent).mockResolvedValue(record);
  vi.mocked(readVisits).mockResolvedValueOnce([]).mockResolvedValue([visit]);
  vi.mocked(readProgress).mockResolvedValue({
    names: new Map([["other", "Demo One"]]),
    history: [{
      id: crypto.randomUUID(), actor_staff_id: "other", event_id: record.id,
      occurred_at: visit.recorded_at, kind: "visit_logged",
      details: { number: 1, visited_at: visit.visited_at, note: visit.note, visit_id: visit.id },
    }],
  });
  render(<EventPage />);
  await screen.findByText("No visits");
  await userEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  await screen.findByText("Site visit 1");
  expect(screen.getByText(/Demo One logged a visit/)).toBeTruthy();
  await userEvent.click(screen.getByRole("tab", { name: "Event details" }));
  await screen.findByText("1 visit");
  expect(screen.getByText("Site visits · 1 completed")).toBeTruthy();
  expect(readVisits).toHaveBeenCalledTimes(2);
});

it("protects pending Back, keeps uncertain retries and locks editors through failed refresh", async () => {
  stubDialog();
  const user = userEvent.setup();
  vi.mocked(getEvent).mockResolvedValueOnce(record).mockResolvedValueOnce(record)
    .mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce({ ...record, revision: 2 });
  vi.mocked(readVisits).mockResolvedValue([]);
  let reject!: () => void;
  const post = vi.fn().mockImplementationOnce(() => new Promise((_, fail) => {
    reject = () => fail(Error("timeout"));
  })).mockResolvedValueOnce(Response.json({ visit_id: crypto.randomUUID(), replayed: true }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await user.click(await screen.findByText("Log a visit"));
  const form = within(screen.getByRole("dialog"));
  await user.click(form.getByRole("button", { name: "Log a visit" }));
  const back = () => act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
  });
  back();
  expect(screen.getByRole("dialog")).toBeTruthy();
  reject();
  await form.findByRole("alert");
  back();
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect((screen.getByText("Retry visit") as HTMLButtonElement).disabled).toBe(false));
  await user.click(screen.getByText("Retry visit"));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Retry visit" }));
  await screen.findByText(/Changes saved. Couldn’t refresh/);
  expect((screen.getByLabelText("Edit contacts") as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByLabelText("Notes") as HTMLTextAreaElement).disabled).toBe(true);
  await user.click(screen.getByText("Try again"));
  await waitFor(() => expect((screen.getByLabelText("Edit contacts") as HTMLButtonElement).disabled).toBe(false));
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0][1].body).toBe(post.mock.calls[1][1].body);
});

it("reviews a hold without a quote or write, retries reads and handles Back on the event", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  vi.mocked(readLinks).mockResolvedValue(holdable);
  vi.mocked(bookingRequest).mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(reviewedHold);
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  render(<EventPage />);
  const trigger = await screen.findByText("Hold date");
  await userEvent.click(trigger);
  const sheet = within(screen.getByRole("dialog"));
  await sheet.findByText(/Couldn’t check Booking/);
  expect(sheet.queryByText("Confirm hold")).toBeNull();
  await userEvent.click(sheet.getByRole("button", { name: "Check again" }));
  await sheet.findByText("Reception · Blue House");
  sheet.getByText("Sample");
  expect(sheet.queryByRole("link")).toBeNull();
  act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
  });
  expect(forward).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(vi.mocked(bookingRequest).mock.calls.map(([, c]) => c.action)).toEqual([
    "review_hold",
    "review_hold",
  ]);
});

it.each([
  { action: "hold", submit: false, via: "Close" },
  { action: "release_hold", submit: false, via: "Back" },
  { action: "hold", submit: true, via: "Back" },
  { action: "release_hold", submit: true, via: "Close" },
] as const)("withdraws the old $action card after a failed check and $via (submit $submit)", async ({ action, submit, via }) => {
  stubDialog();
  const hold = action === "hold";
  const trigger = hold ? "Hold date" : "Release hold";
  const current = hold ? holdable : heldHere;
  const event = Promise.withResolvers<EventRecord>();
  const list = Promise.withResolvers<BookingList>();
  vi.mocked(getEvent).mockResolvedValueOnce(scheduled).mockReturnValueOnce(event.promise).mockResolvedValue(scheduled);
  vi.mocked(readLinks).mockResolvedValueOnce(current).mockReturnValueOnce(list.promise).mockResolvedValue(current);
  if (submit) vi.mocked(bookingRequest).mockResolvedValueOnce({ ...reviewedHold, action, converts: hold });
  vi.mocked(bookingRequest).mockRejectedValueOnce(hold || submit ? new RequestProblem("uncertain") : Error("offline"));
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  render(<EventPage />);
  await userEvent.click(await screen.findByText(trigger));
  const sheet = within(screen.getByRole("dialog"));
  if (submit) {
    await sheet.findByText("Reception · Blue House");
    await userEvent.click(sheet.getByText(hold ? "Confirm hold" : "Release hold"));
  }
  await sheet.findByText("Check again");
  if (via === "Close") await userEvent.click(sheet.getByRole("button", { name: "Close" }));
  else {
    act(() => {
      expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
    });
    expect(forward).toHaveBeenCalledOnce();
  }
  expect(screen.queryByRole("dialog")).toBeNull();
  const withdrawn = () => expect(screen.queryByText(/Available|Hold date|Held for this event|Release hold/)).toBeNull();
  screen.getByText("Refreshing event…");
  withdrawn();
  if (submit) {
    await act(async () => event.reject(Error("offline")));
    await screen.findByText(/Couldn’t refresh/);
    withdrawn();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  } else await act(async () => event.resolve(scheduled));
  await waitFor(() => expect(readLinks).toHaveBeenCalledTimes(2));
  withdrawn();
  await act(async () => list.reject(Error("offline")));
  await screen.findByText("Couldn’t check Booking.");
  withdrawn();
  await userEvent.click(screen.getByRole("button", { name: "Refresh availability" }));
  await screen.findByText(trigger);
  expect(bookingRequest).toHaveBeenCalledTimes(submit ? 2 : 1);
});

const visibleEvent = (visible: boolean) => (
  <ModalVisibility.Provider value={visible}>
    <EventPage />
  </ModalVisibility.Provider>
);
const missingGuests = { ...scheduled, functions: [{ ...scheduled.functions[0], guest_count: null }] };

it("explains a paused availability check while retaining unsaved notes on verified return", async () => {
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  vi.mocked(readLinks).mockResolvedValueOnce(holdable).mockResolvedValue(heldHere);
  const { rerender } = render(visibleEvent(true));
  await screen.findByLabelText("Notes");
  await userEvent.type(screen.getByLabelText("Notes"), "Unsaved note");
  rerender(visibleEvent(false));
  session.listVersion++;
  rerender(visibleEvent(true));
  screen.getByDisplayValue("Unsaved note");
  screen.getByText("Finish editing to refresh availability.");
  expect(screen.queryByText(/Available|Hold date|Checking availability/)).toBeNull();
  expect(getEvent).toHaveBeenCalledOnce();
  await userEvent.clear(screen.getByLabelText("Notes"));
  await screen.findByText("Held for this event by Tejas");
  expect(bookingRequest).not.toHaveBeenCalled();
});

it("keeps the draft editable without offering consent while rechecking the event and Booking", async () => {
  stubDialog();
  const event = Promise.withResolvers<EventRecord>();
  const list = Promise.withResolvers<BookingList>();
  vi.mocked(getEvent).mockResolvedValueOnce(missingGuests).mockReturnValueOnce(event.promise);
  vi.mocked(readLinks).mockResolvedValueOnce(holdable).mockReturnValueOnce(list.promise);
  vi.mocked(bookingRequest).mockResolvedValue(reviewedHold);
  const { rerender } = render(<EventPage />);
  await userEvent.click(await screen.findByText("Hold date"));
  const sheet = within(screen.getByRole("dialog"));
  const guests = sheet.getByLabelText(/Guests/);
  fireEvent.change(guests, { target: { value: "100" } });
  await sheet.findByText("Reception · Blue House");
  session.listVersion++;
  rerender(<EventPage />);
  function editWhileChecking(value: string) {
    sheet.getByText("Checking Booking…");
    expect(sheet.queryByText(/This event changed|Refresh event|Confirm hold|Reception · Blue House/)).toBeNull();
    expect(guests.matches(":disabled")).toBe(false);
    fireEvent.change(guests, { target: { value } });
    expect(bookingRequest).toHaveBeenCalledOnce();
  }
  editWhileChecking("125");
  await act(async () => event.resolve(missingGuests));
  await waitFor(() => expect(readLinks).toHaveBeenCalledTimes(2));
  editWhileChecking("150");
  await act(async () => list.resolve(holdable));
  await sheet.findByText("Reception · Blue House");
  sheet.getByDisplayValue("150");
  expect(vi.mocked(bookingRequest).mock.calls[1][1]).toMatchObject({ action: "review_hold", fill: { guest_count: 150 } });
  expect(sheet.getByRole("button", { name: "Confirm hold" })).toHaveProperty("disabled", false);
});

it("withdraws a retry while rechecking and rejects a changed review on the same event revision", async () => {
  stubDialog();
  const review = Promise.withResolvers<typeof reviewedHold>();
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  vi.mocked(readLinks).mockResolvedValue(holdable);
  vi.mocked(bookingRequest)
    .mockResolvedValueOnce(reviewedHold)
    .mockRejectedValueOnce(Error("timeout"))
    .mockResolvedValueOnce({ committed: false })
    .mockReturnValueOnce(review.promise);
  const { rerender } = render(<EventPage />);
  await userEvent.click(await screen.findByText("Hold date"));
  const sheet = within(screen.getByRole("dialog"));
  await sheet.findByText("Reception · Blue House");
  await userEvent.click(sheet.getByText("Confirm hold"));
  await sheet.findByText("Retry hold");
  session.listVersion++;
  rerender(<EventPage />);
  expect(sheet.queryByText("Retry hold")).toBeNull();
  await waitFor(() => expect(bookingRequest).toHaveBeenCalledTimes(4));
  expect(sheet.queryByText("Retry hold")).toBeNull();
  await act(async () => review.resolve({ ...reviewedHold, proof: "different", converts: false }));
  await sheet.findByText(/Booking changed/);
  expect(sheet.queryByText(/Retry hold|Confirm hold/)).toBeNull();
  expect(vi.mocked(bookingRequest).mock.calls.map(([, c]) => c.action)).toEqual([
    "review_hold", "hold", "reconcile", "review_hold",
  ]);
});

it("protects the losing rep’s draft and ends the refresh loop once a competing hold is verified", async () => {
  stubDialog();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.mocked(getEvent).mockResolvedValueOnce(missingGuests).mockResolvedValue({
    ...scheduled, revision: 2, functions: [{ ...scheduled.functions[0], guest_count: 125 }],
  });
  vi.mocked(readLinks).mockResolvedValueOnce(holdable).mockResolvedValue(heldHere);
  vi.mocked(bookingRequest).mockResolvedValueOnce(reviewedHold).mockRejectedValueOnce(new RequestProblem("stale"));
  render(<EventPage />);
  await userEvent.click(await screen.findByText("Hold date"));
  const sheet = within(screen.getByRole("dialog"));
  fireEvent.change(sheet.getByLabelText(/Guests/), { target: { value: "175" } });
  await sheet.findByText("Reception · Blue House");
  await userEvent.click(sheet.getByText("Confirm hold"));
  await userEvent.click(await sheet.findByText("Refresh event"));
  const back = await sheet.findByText("Back to event");
  sheet.getByText(/no longer hold this date/);
  expect(sheet.queryByText(/Refresh event|Confirm hold/)).toBeNull();
  await userEvent.click(back);
  expect(confirm).toHaveBeenCalledWith("Discard your unsaved changes?");
  expect(sheet.getByDisplayValue("175").matches(":disabled")).toBe(true);
  await userEvent.click(back);
  expect(screen.queryByRole("dialog")).toBeNull();
  await screen.findByText("Held for this event by Tejas");
  screen.getByText("125 guests");
  expect(bookingRequest).toHaveBeenCalledTimes(2);
});

it("retries each denied Booking list only on request and retains the unsaved answer", async () => {
  stubDialog();
  session.recheck.mockResolvedValue(true);
  vi.mocked(getEvent).mockResolvedValue(missingGuests);
  vi.mocked(readLinks).mockResolvedValue(holdable);
  vi.mocked(bookingRequest).mockResolvedValue(reviewedHold);
  const { rerender } = render(visibleEvent(true));
  await userEvent.click(await screen.findByText("Hold date"));
  const sheet = within(screen.getByRole("dialog"));
  fireEvent.change(sheet.getByLabelText(/Guests/), { target: { value: "400" } });
  await sheet.findByText("Reception · Blue House");
  vi.mocked(readLinks).mockRejectedValueOnce({ code: "42501" }).mockRejectedValueOnce({ code: "42501" });
  session.listVersion++;
  rerender(visibleEvent(true));
  for (const attempt of [1, 2]) {
    await waitFor(() => expect(session.recheck).toHaveBeenCalledTimes(attempt));
    rerender(visibleEvent(false));
    if (attempt === 2) session.listVersion++;
    await act(async () => rerender(visibleEvent(true)));
    expect(sheet.getByDisplayValue("400").matches(":disabled")).toBe(true);
    expect(sheet.queryByText("Confirm hold")).toBeNull();
    expect(sheet.queryByText("Reception · Blue House")).toBeNull();
    expect(readLinks).toHaveBeenCalledTimes(1 + attempt);
    await userEvent.click(sheet.getByRole("button", { name: "Refresh event" }));
  }
  await sheet.findByText("Reception · Blue House");
  sheet.getByDisplayValue("400");
  expect(session.recheck).toHaveBeenCalledTimes(2);
  expect(readLinks).toHaveBeenCalledTimes(4);
  expect(vi.mocked(bookingRequest).mock.calls.map(([, c]) => c.action)).toEqual([
    "review_hold",
    "review_hold",
  ]);
});

it("does not restart a denied hold review when staff verification restores the tree", async () => {
  stubDialog();
  session.recheck.mockResolvedValue(true);
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  vi.mocked(readLinks).mockResolvedValue(holdable);
  vi.mocked(bookingRequest)
    .mockRejectedValueOnce(new RequestProblem("denied"))
    .mockRejectedValueOnce(new RequestProblem("denied"))
    .mockResolvedValue(reviewedHold);
  const { rerender } = render(visibleEvent(true));
  await userEvent.click(await screen.findByText("Hold date"));
  const sheet = within(screen.getByRole("dialog"));
  for (const attempt of [1, 2]) {
    await waitFor(() => expect(session.recheck).toHaveBeenCalledTimes(attempt));
    rerender(visibleEvent(false));
    if (attempt === 2) session.listVersion++;
    await act(async () => rerender(visibleEvent(true)));
    const retry = await sheet.findByText("Check again");
    expect(bookingRequest).toHaveBeenCalledTimes(attempt);
    expect(sheet.queryByText("Confirm hold")).toBeNull();
    await userEvent.click(retry);
  }
  await sheet.findByText("Reception · Blue House");
  expect(bookingRequest).toHaveBeenCalledTimes(3);
});

function unverifiedLink(): BookingList {
  return {
    covered: [],
    actions: {},
    review: "private-proof",
    availability: { f: { "Blue House": { kind: "review" } } },
    links: [
      {
        id: "4",
        booking: { id: "4", status: "preconfirmed", name: "Previous name", phone: "9000000103", periods: [] },
        verified_status: "preconfirmed",
        names: { f: "Reception" },
        functions: ["f"],
        current: ["f"],
        covered: [],
        retired: false,
      },
    ],
  };
}

it("withdraws consent as soon as a review starts and protects an uncertain hold through failed reads", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  vi.mocked(readLinks).mockResolvedValueOnce(holdable).mockResolvedValue(unverifiedLink());
  vi.mocked(bookingRequest).mockResolvedValue(reviewedHold);
  const { rerender } = render(<EventPage />);
  await userEvent.click(await screen.findByText("Hold date"));
  const sheet = within(screen.getByRole("dialog"));
  await sheet.findByText("Reception · Blue House");
  const pending = Promise.withResolvers<BookingList>();
  vi.mocked(readLinks).mockReturnValueOnce(pending.promise);
  session.listVersion++;
  rerender(<EventPage />);
  await waitFor(() => expect(readLinks).toHaveBeenCalledTimes(2));
  expect(sheet.queryByText("Confirm hold")).toBeNull();
  expect(sheet.queryByText("Reception · Blue House")).toBeNull();
  await act(async () => pending.resolve(unverifiedLink()));
  await userEvent.click(sheet.getByRole("button", { name: "Close" }));
  await screen.findByText("Check coverage for Reception.");
  expect(document.body.textContent).not.toMatch(/private-proof|Previous name|9000000103/);
  expect(screen.queryByText(/Hold date|Release hold/)).toBeNull();
  vi.mocked(readLinks).mockRejectedValueOnce(Error("offline"));
  await userEvent.click(screen.getByRole("button", { name: "Refresh availability" }));
  await screen.findByText("Couldn’t check Booking.");
  expect(screen.queryByText(/Hold date|Release hold|Available/)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Refresh availability" }));
  await screen.findByText("Check coverage for Reception.");
  expect(screen.queryByText(/Hold date|Release hold/)).toBeNull();
  expect(bookingRequest).toHaveBeenCalledOnce();
});

it.each(["lost", "converted"])(
  "withdraws the hold review on verified return to a %s inquiry",
  async (stage) => {
    stubDialog();
    const pending = Promise.withResolvers<EventRecord>();
    vi.mocked(getEvent)
      .mockResolvedValueOnce(scheduled)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ ...scheduled, revision: 2, stage });
    vi.mocked(readLinks)
      .mockResolvedValueOnce(holdable)
      .mockResolvedValue({ ...free, actions: {}, review: "changed" });
    vi.mocked(bookingRequest).mockResolvedValueOnce(reviewedHold);
    const { rerender } = render(visibleEvent(true));
    await userEvent.click(await screen.findByText("Hold date"));
    const sheet = within(screen.getByRole("dialog"));
    await sheet.findByText("Reception · Blue House");
    rerender(visibleEvent(false));
    if (stage === "converted") session.listVersion++;
    rerender(visibleEvent(true));
    expect(sheet.queryByText("Confirm hold")).toBeNull();
    expect(sheet.queryByText("Reception · Blue House")).toBeNull();
    await act(async () => pending.resolve({ ...scheduled, revision: 2, stage }));
    await sheet.findByText(/This event changed/);
    await userEvent.click(sheet.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Hold date")).toBeNull();
    expect(bookingRequest).toHaveBeenCalledOnce();
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H3"));
  },
);

it("keeps both originals and private scan references out of the hold review", async () => {
  stubDialog();
  vi.stubGlobal("URL", { createObjectURL: () => "blob:private-photo", revokeObjectURL: vi.fn() });
  vi.mocked(requestPhotos).mockImplementation(async (_, params) =>
    params.event
      ? Response.json([{ draft_id: "private-scan", sides: ["front", "back"] }])
      : new Response("private photo"),
  );
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  vi.mocked(readLinks).mockResolvedValue(holdable);
  vi.mocked(bookingRequest).mockResolvedValueOnce(reviewedHold);
  render(<EventPage />);
  await userEvent.click(await screen.findByText("View both"));
  fireEvent.load(await screen.findByAltText("Front of form"));
  await screen.findByRole("img", { name: "Front of form" });
  await userEvent.click(screen.getByRole("button", { name: "View back page" }));
  fireEvent.load(await screen.findByAltText("Back of form"));
  await screen.findByRole("img", { name: "Back of form" });
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  const before = vi.mocked(requestPhotos).mock.calls.length;
  await userEvent.click(await screen.findByText("Hold date"));
  await screen.findByText("Reception · Blue House");
  expect(screen.getByRole("dialog").textContent).not.toMatch(/private|scan|blob:|photo/i);
  expect(JSON.stringify(vi.mocked(bookingRequest).mock.calls[0][1])).not.toMatch(/private|scan|blob:|photo/i);
  expect(requestPhotos).toHaveBeenCalledTimes(before);
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.getByText("View both")).toBeTruthy();
});

it("keeps an all-Lost list searchable and counts each inquiry once across shared contacts", async () => {
  stubDialog();
  const closed = {
    ...record, stage: "lost", lossReason: "Price too high", estimatePaise: null, ownerPhotoUrl: null,
    functions: [{ name: "Wedding", position: 1, event_date: null, event_month: "2099-02" }],
    visit: visitIndicator(1),
  };
  const second = { ...closed, id: "second", visit: visitIndicator(0) };
  const other = { ...closed, id: "other", owner_staff_id: "other", owner: { display_name: "Yasmin" } };
  const exact = {
    ...closed, id: "exact",
    functions: [{ name: "Wedding", position: 1, event_date: "2099-02-18" }],
  };
  const rows = [closed, second, other, exact];
  vi.mocked(listTimeline).mockResolvedValue(rows);
  const person = { full_name: "Ananya Rao", phone_e164: "+919123456780" };
  vi.mocked(listSearchContacts).mockResolvedValue([
    ...rows.map(({ id }) => ({ id, event_id: id, is_primary: true, person })),
    { id: "extra", event_id: closed.id, is_primary: false, person: { ...person, full_name: "Ananya Shah" } },
  ]);
  render(<Workspace tab="events" />, { wrapper: EventsView });
  const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
  await screen.findByText("4 lost inquiries are hidden");
  expect(screen.queryByText("No events yet")).toBeNull();
  expect(screen.queryByText("Reset filters")).toBeNull();
  expect(screen.queryByText("February 2099")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  await click("Show lost inquiries");
  expect(screen.getAllByRole("link")).toHaveLength(4);
  await click("Remove Lost filter");
  screen.getByText("4 lost inquiries are hidden");
  await userEvent.type(screen.getByRole("searchbox"), "Ananya");
  await screen.findByText("No matches in this list");
  screen.getByText("4 lost inquiries match “Ananya”");
  await click("Filters");
  await click("Tejas");
  await click("Visited");
  await click("Month only");
  await click("Show 0 events");
  screen.getByText("1 lost inquiry matches “Ananya”");
  await click("Show lost inquiry");
  screen.getByDisplayValue("Ananya");
  screen.getByRole("button", { name: "Filters, 4 selected" });
  screen.getByText("February 2099");
  screen.getByText("1 event");
  const row = screen.getByRole("link");
  expect(row.dataset.event).toBe(closed.id);
  within(row).getByText("Wedding · Price too high · Day undecided");
  within(row).getByRole("img", { name: "Assigned to Tejas" });
  await click("Remove Lost filter");
  screen.getByRole("button", { name: "Filters, 3 selected" });
  screen.getByText("Month only");
  screen.getByText("1 lost inquiry matches “Ananya”");
  await click("Clear all");
  const input = screen.getByRole("searchbox");
  fireEvent.change(input, { target: { value: "+91 (91234) 56780" } });
  screen.getByText("4 lost inquiries match “+91 (91234) 56780”");
  await click("Show lost inquiries");
  expect(screen.getAllByRole("link")).toHaveLength(4);
  await click("Clear all");
  screen.getByDisplayValue("+91 (91234) 56780");
  fireEvent.change(input, { target: { value: "Nobody" } });
  screen.getByText("No matching events");
  expect(screen.queryByRole("button", { name: /Show lost/ })).toBeNull();
  expect(listSearchContacts).toHaveBeenCalledOnce();
});

it("qualifies empty visit results when a Lost match is known but daily visit details are missing", async () => {
  stubDialog();
  const event = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
  const closed = { ...event, id: "closed", stage: "lost", visit: visitIndicator(1) };
  vi.mocked(listTimeline).mockResolvedValue([event, closed]);
  vi.mocked(listSearchContacts).mockResolvedValue([event, closed].map(({ id }) => ({
    ...record.contacts[0], event_id: id,
  })));
  render(<Workspace tab="events" />, { wrapper: EventsView });
  await userEvent.type(screen.getByRole("searchbox"), "Sample");
  await screen.findByText("1 lost inquiry also matches");
  const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
  await click("Filters");
  await click("Visited");
  await click("Show 0 events");
  screen.getByText(/Visit details unavailable for 1 event/);
  screen.getByRole("heading", { name: "No confirmed matches" });
  screen.getByText("1 lost inquiry matches “Sample”");
  await click("Show lost inquiry");
  expect(screen.getByRole("link").dataset.event).toBe(closed.id);
  expect(screen.queryByText(/Visit details unavailable/)).toBeNull();
});

it("reveals the off-screen Filters button when the keyboard opens Lost results", async () => {
  const event = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
  const closed = { ...event, id: "closed", stage: "lost" };
  vi.mocked(listTimeline).mockResolvedValue([event, closed]);
  vi.mocked(listSearchContacts).mockResolvedValue([event, closed].map(({ id }) => ({
    ...record.contacts[0], event_id: id,
  })));
  render(<Workspace tab="events" />, { wrapper: EventsView });
  await userEvent.type(screen.getByRole("searchbox"), "Sample");
  const offer = await screen.findByRole("button", { name: "Show lost inquiry" });
  const trigger = screen.getByRole("button", { name: "Filters" });
  const area = screen.getByRole("banner").parentElement!;
  const footer = screen.getByRole("navigation").parentElement!;
  area.getBoundingClientRect = () => new DOMRect(0, 0, 320, 400);
  footer.getBoundingClientRect = () => new DOMRect(0, 342, 320, 58);
  trigger.getBoundingClientRect = () => new DOMRect(214, 5 - area.scrollTop, 44, 44);
  area.scrollTop = 94;
  offer.focus();
  await userEvent.keyboard("{Enter}");
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
});

it("derives the daily list and hidden matches from the fresh stage on each detail return", async () => {
  const event = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
  const closed = { ...event, stage: "lost", lossReason: "No response" };
  const next = { ...event, id: "next", stage: "converted" };
  vi.mocked(listTimeline).mockResolvedValue([event, next]);
  vi.mocked(listSearchContacts).mockResolvedValue([event, next].map(({ id }) => ({
    id, event_id: id, is_primary: true, person: record.contacts[0].person,
  })));
  const list = <Workspace tab="events" />;
  const view = render(list, { wrapper: EventsView });
  await userEvent.type(screen.getByRole("searchbox"), "Sample");
  await screen.findByText("2 matching events");
  const openFirst = () => {
    const link = screen.getAllByRole("link")[0];
    link.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(link);
    view.rerender(<div>Details</div>);
  };
  openFirst();
  vi.mocked(listTimeline).mockResolvedValue([closed, next]);
  view.rerender(list);
  await screen.findByText("1 lost inquiry also matches");
  screen.getByText("1 event");
  expect(screen.getByRole("link")).toBe(document.activeElement);
  expect(screen.getByRole("link").dataset.event).toBe("next");
  await userEvent.click(screen.getByText("Show lost inquiry"));
  screen.getByText("Reception · No response");
  openFirst();
  vi.mocked(listTimeline).mockResolvedValue([event, next]);
  view.rerender(list);
  await screen.findByText("0 matching events");
  screen.getByDisplayValue("Sample");
  expect(screen.queryByRole("link")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Remove Lost filter" }));
  screen.getByText("2 matching events");
  screen.getByText("2 events");
  expect(screen.queryByText(/lost inquiry/i)).toBeNull();
});

it("never offers hidden search results from an incomplete or denied read", async () => {
  const row = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
  vi.mocked(listTimeline).mockResolvedValue([row, { ...row, id: "closed", stage: "lost" }]);
  const read = Promise.withResolvers<never>();
  vi.mocked(listSearchContacts)
    .mockResolvedValueOnce([{ ...record.contacts[0], event_id: "closed" }])
    .mockReturnValueOnce(read.promise);
  const view = render(<Workspace tab="events" />, { wrapper: EventsView });
  await userEvent.type(screen.getByRole("searchbox"), "Sample");
  await screen.findByText("1 lost inquiry matches “Sample”");
  session.listVersion++;
  view.rerender(<Workspace tab="events" />);
  expect(screen.queryByText(/lost inquiry/i)).toBeNull();
  await waitFor(() => expect(listSearchContacts).toHaveBeenCalledTimes(2));
  await act(async () => read.reject({ code: "42501" }));
  await screen.findByRole("alert");
  expect(session.recheck).toHaveBeenCalledOnce();
  expect(screen.queryByText(/lost inquiry/i)).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});

it("filters search hits before grouping, returns once and clears filters independently", async () => {
  stubDialog();
  const rows = [
    { id: "both", stage: "quote_sent", owner: "Tejas", date: "2099-01-04", completed: 1, scheduled: true },
    { id: "past", stage: "quote_sent", owner: "Yasmin", date: "2099-02-04", completed: 2, scheduled: false },
    { id: "planned", stage: "lost", owner: "Yasmin", date: "2099-02-05", completed: 0, scheduled: true },
    { id: "other", stage: "quote_sent", owner: "Tejas", date: null, completed: 1, scheduled: false },
  ].map(({ id, stage, owner, date, completed, scheduled }) => ({
    ...record,
    id,
    stage,
    owner: { display_name: owner },
    owner_staff_id: owner,
    estimatePaise: null,
    ownerPhotoUrl: null,
    visit: visitIndicator(completed, scheduled),
    functions: [{ name: "Wedding", position: 1, event_date: date }],
  }));
  vi.mocked(listTimeline).mockResolvedValue(rows);
  vi.mocked(listSearchContacts).mockResolvedValue(
    rows.slice(0, 3).map(({ id }) => ({
      id,
      event_id: id,
      is_primary: false,
      person: { full_name: "Relative " + id, phone_e164: "+919123456780" },
    })),
  );
  const list = <Workspace tab="events" />;
  const view = render(<EventsView>{list}</EventsView>);
  const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
  await userEvent.type(screen.getByRole("searchbox"), "Rel");
  await screen.findByText("2 matching events");
  screen.getByText("1 lost inquiry also matches");
  await click("Filters");
  for (const choice of ["Tejas", "Yasmin", "Quote sent", "Visited"]) await click(choice);
  await click("Show 2 events");
  screen.getByText("2 matching events");
  expect(screen.queryByText(/lost inquiry/i)).toBeNull();
  expect(screen.getAllByText("1 event")).toHaveLength(2);
  expect(screen.queryByText("Date not decided")).toBeNull();
  expect(listSearchContacts).toHaveBeenCalledOnce();
  const row = screen.getByRole("link", { name: /Relative past/ });
  within(row).getByText("2 visits");
  row.addEventListener("click", (event) => event.preventDefault());
  await userEvent.click(row);
  view.rerender(<EventsView>Detail</EventsView>);
  vi.mocked(listTimeline).mockResolvedValue(
    rows.map((event) => (event.id === "past" ? { ...event, visit: visitIndicator(3) } : event)),
  );
  view.rerender(<EventsView>{list}</EventsView>);
  expect(await screen.findByRole("link", { name: /Relative past/ })).toBe(document.activeElement);
  within(screen.getByRole("link", { name: /Relative past/ })).getByText("3 visits");
  screen.getByText("2 matching events");
  screen.getByDisplayValue("Rel");
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  await click("Filters, 4 selected");
  await click("Month only");
  screen.getByRole("button", { name: "Show 0 events" });
  act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm" })).toBe(false);
  });
  expect(forward).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
  screen.getByText("2 matching events");
  screen.getByDisplayValue("Rel");
  expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm" })).toBe(true);
  const currentEntry = { index: 0 };
  vi.stubGlobal("navigation", { currentEntry, entries: () => [] });
  const go = vi.spyOn(history, "go").mockImplementation(() => {});
  await click("Filters, 4 selected");
  await click("Month only");
  currentEntry.index = 1;
  act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/event?id=past" })).toBe(false);
  });
  expect(go).toHaveBeenCalledWith(-1);
  expect(screen.queryByRole("dialog")).toBeNull();
  screen.getByText("2 matching events");
  screen.getByDisplayValue("Rel");
  currentEntry.index = 0;
  await click("Filters, 4 selected");
  await click("Clear inquiry stage");
  await click("Lost");
  await click("Show 0 events");
  screen.getByText("0 matching events");
  expect(screen.queryByText("No events yet")).toBeNull();
  await click("Reset filters");
  screen.getByText("2 matching events");
  screen.getByDisplayValue("Rel");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Filters" }));
  await click("Filters");
  await click("Scheduled");
  await click("Show 1 event");
  screen.getByText("1 lost inquiry also matches");
  await click("Clear search");
  await screen.findByText("1 matching event");
  expect(screen.queryByText(/lost inquiry/i)).toBeNull();
  screen.getByRole("button", { name: "Filters, 1 selected" });
  view.rerender(
    <EventsView key="another">
      <Workspace tab="events" />
    </EventsView>,
  );
  await screen.findByText("Date not decided");
  screen.getByRole("button", { name: "Filters" });
  expect(screen.getAllByRole("link")).toHaveLength(3);
});

it.each(["apply", "dismiss"])("keeps a pending filter draft through an empty read until %s", async (choice) => {
  stubDialog();
  session.recheck.mockResolvedValue(true);
  let finish!: (events: []) => void;
  vi.mocked(listTimeline).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  render(<Workspace tab="events" />, { wrapper: EventsView });
  const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
  await click("Filters");
  await click("Lost");
  await act(async () => finish([]));
  expect(screen.getByRole("button", { name: "Lost" }).getAttribute("aria-pressed")).toBe("true");
  if (choice === "apply") {
    await click("Show 0 events");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Filters, 1 selected" }));
    await click("Reset filters");
  } else {
    await click("Close");
  }
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Filters" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByText("Add event"));
});

it("returns to the nav Add button if refreshing replaces the illustrated opener", async () => {
  stubDialog();
  session.recheck.mockResolvedValue(true);
  vi.mocked(listTimeline).mockResolvedValueOnce([]).mockResolvedValueOnce([
    { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null },
  ]);
  const view = render(<Workspace tab="events" />, { wrapper: EventsView });
  await userEvent.click(await screen.findByText("Add event"));
  session.listVersion++;
  view.rerender(<Workspace tab="events" />);
  await screen.findByText("Sample");
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(document.activeElement).toBe(screen.getByLabelText("Add event"));
});

it("preserves filter edits through a failed focus refresh and returns focus on clearing", async () => {
  stubDialog();
  const event = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
  vi.mocked(listTimeline)
    .mockResolvedValueOnce([event])
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce([event]);
  const view = render(<Workspace tab="events" />, { wrapper: EventsView });
  await screen.findByText("Date not decided");
  const trigger = screen.getByRole("button", { name: "Filters" });
  await userEvent.click(trigger);
  const sheet = within(screen.getByRole("dialog"));
  await userEvent.click(sheet.getByRole("button", { name: "Tejas" }));
  await userEvent.click(sheet.getByRole("button", { name: "New inquiry" }));
  session.listVersion++;
  view.rerender(<Workspace tab="events" />);
  await userEvent.click(await sheet.findByRole("button", { name: /retry|try again/i }));
  const show = await sheet.findByRole("button", { name: "Show 1 event" });
  expect(sheet.getByRole("button", { name: "Tejas" }).getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(show);
  screen.getByRole("button", { name: "Filters, 2 selected" });
  await userEvent.click(screen.getByRole("button", { name: "Clear all" }));
  expect(document.activeElement).toBe(trigger);
  expect(listTimeline).toHaveBeenCalledTimes(3);
});

it("does not restore a late row behind a newly opened filter sheet", async () => {
  stubDialog();
  const event = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
  let finish!: (events: (typeof event)[]) => void;
  vi.mocked(listTimeline).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  rememberPosition({ staffId: session.staff.id, id: event.id, month: "pending", top: 500, offset: 40 });
  render(<Workspace tab="events" />, { wrapper: EventsView });
  await userEvent.click(screen.getByRole("button", { name: "Filters" }));
  await act(async () => finish([event]));
  expect(document.activeElement).not.toBe(screen.getByRole("link"));
  expect(sessionStorage.getItem("crm-events-position")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Filters" }));
});

it("returns from a hold review to the filtered search and its selected event", async () => {
  stubDialog();
  const event = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
  vi.mocked(listTimeline).mockResolvedValue([event, { ...event, id: "other", stage: "lost" }]);
  vi.mocked(listSearchContacts).mockResolvedValue(
    [record.id, "other"].map((event_id) => ({
      id: event_id,
      event_id,
      is_primary: true,
      person: record.contacts[0].person,
    })),
  );
  vi.mocked(getEvent).mockResolvedValue(scheduled);
  vi.mocked(readLinks).mockResolvedValue(holdable);
  vi.mocked(bookingRequest).mockResolvedValueOnce(reviewedHold);
  const list = <Workspace tab="events" />;
  const view = render(list, { wrapper: EventsView });
  await userEvent.type(screen.getByRole("searchbox"), "Sam");
  await screen.findByText("1 matching event");
  screen.getByText("1 lost inquiry also matches");
  await userEvent.click(screen.getByRole("button", { name: "Filters" }));
  await userEvent.click(screen.getByRole("button", { name: "New inquiry" }));
  await userEvent.click(screen.getByRole("button", { name: "Show 1 event" }));
  expect(screen.queryByText(/lost inquiry/i)).toBeNull();
  const row = screen.getByRole("link");
  row.addEventListener("click", (event) => event.preventDefault());
  await userEvent.click(row);
  router.query.from = "events";
  view.rerender(<EventPage />);
  await userEvent.click(await screen.findByText("Hold date"));
  await screen.findByText("Reception · Blue House");
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  view.rerender(list);
  expect(await screen.findByRole("link")).toBe(document.activeElement);
  screen.getByDisplayValue("Sam");
  screen.getByText("1 matching event");
  screen.getByRole("button", { name: "Filters, 1 selected" });
});

it("reviews current ownership and keeps the chosen rep through conflict and lost response", async () => {
  stubDialog();
  const representatives = ["first","second","third"].map((id,i)=>({...session.staff,id,active:true,display_name:["Tejas","Demo One","Lee"][i]}));
  vi.mocked(listActiveStaff).mockResolvedValue(representatives);
  vi.mocked(getEvent).mockResolvedValueOnce(record).mockResolvedValueOnce({...record,revision:2,owner_staff_id:"third",owner:representatives[2]})
    .mockResolvedValue({...record,revision:3,owner_staff_id:"second",owner:representatives[1]});
  const post = vi.fn().mockResolvedValueOnce(Response.json({kind:"stale"},{status:409})).mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(Response.json({revision:3}));
  vi.stubGlobal("fetch",post);
  render(<EventPage/>);
  fireEvent.click(await screen.findByRole("button",{name:/Change event owner, currently Tejas/}));
  fireEvent.change(await screen.findByLabelText("Event owner"),{target:{value:"second"}});
  fireEvent.click(screen.getByText("Save owner"));
  await screen.findByText("Current event owner · Lee");
  expect((screen.getByLabelText("Event owner") as HTMLSelectElement).value).toBe("second");
  fireEvent.click(screen.getByText("Review my edits"));
  fireEvent.click(screen.getByText("Save owner"));
  fireEvent.click(await screen.findByText("Retry save"));
  await screen.findByRole("button",{name:/Change event owner, currently Demo One/});
  expect(post.mock.calls.map(([url])=>url)).toEqual(Array(3).fill("/api/crm/owner"));
  const payload=JSON.parse(post.mock.calls[1][1].body);
  expect(payload).toEqual({owner_staff_id:"second",event_id:record.id,revision:2,request_id:expect.any(String)});
  expect(post.mock.calls[2][1].body).toBe(post.mock.calls[1][1].body);
  expect(screen.getByText(/^Call Sample/)).toBeTruthy();
});

it("guards assignment drafts on Back and reload while staff verification hides the dialog", async () => {
  stubDialog();
  vi.spyOn(history, "forward").mockImplementation(() => {});
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  vi.mocked(getEvent).mockResolvedValue(record);
  vi.mocked(listActiveStaff).mockResolvedValue([
    { id: "second", display_name: "Demo One", active: true, auth_user_id: "other" },
  ]);
  const page = (visible: boolean) => <ModalVisibility.Provider value={visible}><EventPage /></ModalVisibility.Provider>;
  const view = render(page(true));
  const back = () => router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" });
  fireEvent.click(await screen.findByRole("button", { name: /^Call Sample/ }));
  fireEvent.change(await screen.findByLabelText("Task"), { target: { value: "Call later" } });
  view.rerender(page(false));
  expect(unloadBlocked()).toBe(true);
  expect(back()).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
  view.rerender(page(true));
  act(() => { expect(back()).toBe(false); });
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByDisplayValue("Call later")).toBeTruthy();
  confirm.mockReturnValueOnce(true);
  act(() => { expect(back()).toBe(false); });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(unloadBlocked()).toBe(false);
  expect(back()).toBe(true);
});

it("keeps the owner filter and focuses its next result after a transfer, even when the last row leaves", async () => {
  stubDialog();
  const event = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
  const next = { ...event, id: "z" };
  const rep = { ...session.staff, id: "second", active: true, display_name: "Demo One" };
  const moved = { ...event, owner_staff_id: rep.id, owner: rep, revision: 2 };
  vi.mocked(listActiveStaff).mockResolvedValue([rep, { ...rep, id: "first", display_name: "Tejas" }]);
  vi.mocked(listTimeline).mockResolvedValueOnce([event, next]).mockResolvedValueOnce([moved, next])
    .mockResolvedValue([moved]);
  vi.mocked(getEvent).mockResolvedValueOnce(record).mockResolvedValue(moved);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ revision: 2 })));
  const list = <Workspace tab="events" />;
  const view = render(list, { wrapper: EventsView });
  await screen.findAllByRole("link");
  const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  click("Filters");
  click("Tejas");
  click("Show 2 events");
  const link = screen.getAllByRole("link").find((row) => row.dataset.event === record.id)!;
  link.addEventListener("click", (e) => e.preventDefault());
  fireEvent.click(link);
  router.query.from = "events";
  view.rerender(<EventPage />);
  fireEvent.click(await screen.findByRole("button", { name: /Change event owner/ }));
  fireEvent.change(await screen.findByLabelText("Event owner"), { target: { value: rep.id } });
  click("Save owner");
  await screen.findByRole("button", { name: /currently Demo One/ });
  click("Back");
  expect(router.back).toHaveBeenCalledOnce();
  view.rerender(list);
  const remaining = await screen.findByRole("link");
  expect(remaining).toBe(document.activeElement);
  expect(remaining.dataset.event).toBe(next.id);
  screen.getByText("1 matching event");
  session.listVersion++;
  view.rerender(<Workspace tab="events" />);
  await screen.findByText("No matching events");
  within(screen.getByRole("group", { name: "Active filters" })).getByRole("img", { name: "Tejas" });
  click("Filters, 1 selected");
  expect(screen.getByRole("button", { name: "Tejas" })).toBeTruthy();
});

it("protects an owner change through Back, verification and a pending save", async () => {
  stubDialog();
  vi.spyOn(history, "forward").mockImplementation(() => {});
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  const save = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(save.promise));
  const rep = { ...session.staff, id: "second", active: true, display_name: "Demo One" };
  vi.mocked(listActiveStaff).mockResolvedValue([rep, { ...rep, id: "first", display_name: "Tejas" }]);
  vi.mocked(getEvent).mockResolvedValueOnce(record)
    .mockResolvedValue({ ...record, owner_staff_id: rep.id, owner: rep, revision: 2 });
  const page = (visible: boolean) => <ModalVisibility.Provider value={visible}><EventPage /></ModalVisibility.Provider>;
  const view = render(page(true));
  const back = () => router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" });
  fireEvent.click(await screen.findByRole("button", { name: /Change event owner/ }));
  fireEvent.change(await screen.findByLabelText("Event owner"), { target: { value: rep.id } });
  act(() => { expect(back()).toBe(false); });
  expect(confirm).toHaveBeenCalledWith("Discard this owner change?");
  fireEvent.click(screen.getByText("Save owner"));
  view.rerender(page(false));
  expect(back()).toBe(false);
  expect(unloadBlocked()).toBe(true);
  view.rerender(page(true));
  expect(back()).toBe(false);
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByRole("dialog")).toBeTruthy();
  await act(async () => save.resolve(Response.json({ revision: 2 })));
  await screen.findByRole("button", { name: /currently Demo One/ });
  expect(back()).toBe(true);
  expect(unloadBlocked()).toBe(false);
});

it("prevents owner edits during a notes draft and removes the control after closure", async () => {
  vi.mocked(getEvent).mockResolvedValueOnce(record).mockResolvedValue({ ...record, revision: 2, stage: "lost" });
  const view = render(<EventPage />);
  fireEvent.change(await screen.findByLabelText("Notes"), { target: { value: "New draft" } });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: /Change event owner/ }).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "" } });
  session.listVersion++;
  view.rerender(<EventPage />);
  await screen.findByText("Lost");
  expect(screen.queryByRole("button", { name: /Change event owner/ })).toBeNull();
});

it.each([
  ["New", "Other"],
  ["New", "Date unavailable"],
  ["New", "No response"],
  ["Quote sent", "Other"],
  ["Quote sent", "Price too high"],
  ["Quote sent", "No response"],
])("keeps the entire %s outcome paste for %s until corrected", async (stage, choice) => {
  stubDialog();
  const user = userEvent.setup();
  const reason = choice === "No response" ? null : choice;
  const sentPrice = stage === "Quote sent" ? { id: crypto.randomUUID(), amount_paise: 500000, gst: null } : undefined;
  const event = sentPrice ? { ...record, stage: "quote_sent", sentPrice } : record;
  const post = vi.fn().mockResolvedValue(Response.json({ id: "saved" }));
  vi.stubGlobal("fetch", post);
  const changed = vi.fn();
  render(<QuoteOutcomeSheet event={event} onDismiss={vi.fn()} onPending={vi.fn()} onChanged={changed} />);
  const decline = sentPrice ? "Quote declined" : "Inquiry declined";
  await user.click(screen.getByText(reason ? decline : "No response"));
  if (reason) await user.click(screen.getByRole("radio", { name: reason }));
  const label = reason === "Other" ? "Reason · Required" : "Note · Optional";
  const note = screen.getByRole("textbox", { name: label }) as HTMLTextAreaElement;
  const save = screen.getByRole("button", { name: "Mark as lost" }) as HTMLButtonElement;
  expect(save.disabled).toBe(reason === "Other");

  const start = "QA family decision. 💬\n";
  const end = "\nFINAL: Family wants a call only after March.";
  const corrected = start + "a".repeat(2000 - start.length - end.length) + end;
  const draft = start + "b".repeat(197) + corrected.slice(start.length);
  await user.click(note);
  await user.paste(draft);
  expect(note.value).toBe(draft);
  expect(note.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("textbox", { description: /2,197 of 2,000 characters.*Remove 197/ })).toBe(note);
  expect(screen.getByRole("status").textContent).toMatch(/over the 2,000-character limit/i);
  expect(save.disabled).toBe(true);
  await user.click(save);
  expect(post).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();

  await user.click(note);
  note.setSelectionRange(start.length, start.length + 197);
  await user.keyboard("{Backspace}");
  expect(note.value).toBe(corrected);
  expect(note.getAttribute("aria-invalid")).not.toBe("true");
  expect(screen.getByRole("textbox", { description: "2,000 of 2,000 characters" })).toBe(note);
  expect(screen.getByRole("status").textContent).toMatch(/within the character limit/i);
  expect(save.disabled).toBe(false);
  expect(post).not.toHaveBeenCalled();
  await user.tab();
  await user.tab();
  expect(document.activeElement).toBe(save);
  await user.keyboard("{Enter}");
  expect(post).toHaveBeenCalledOnce();
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    decision: reason ? "declined" : "no_response", reason, note: corrected, quote_id: sentPrice?.id ?? null,
  });
});

it("keeps a long note across reason changes and counts trailing line breaks before trimming", async () => {
  stubDialog();
  const user = userEvent.setup();
  render(<QuoteOutcomeSheet event={record} onDismiss={vi.fn()} onPending={vi.fn()} onChanged={vi.fn()} />);
  await user.click(screen.getByText("Inquiry declined"));
  const note = screen.getByRole("textbox") as HTMLTextAreaElement;
  const save = screen.getByRole("button", { name: "Mark as lost" }) as HTMLButtonElement;
  await user.click(note);
  const text = "a".repeat(1997) + "💬";
  await user.paste(text);
  expect(save.disabled).toBe(true);
  await user.click(screen.getByRole("radio", { name: "Other" }));
  await user.click(note);
  await user.keyboard("{End}{Enter}");
  expect(save.disabled).toBe(false);
  await user.keyboard("{Enter}");
  expect(note.value).toBe(text + "\n\n");
  expect(screen.getByRole("textbox", { description: /Remove 1$/ })).toBe(note);
  // The sheet must reveal the correction with the focused field when the keyboard opens.
  expect(note.closest("[data-sheet-field]")?.contains(screen.getByText(/Remove 1$/))).toBe(true);
  expect(save.disabled).toBe(true);
  await user.click(screen.getByRole("radio", { name: "Event cancelled" }));
  expect(screen.getByLabelText("Note · Optional")).toBe(note);
  expect(note.value).toBe(text + "\n\n");
  expect(save.disabled).toBe(true);
  await user.clear(note);
  expect(save.disabled).toBe(false);
});

it("keeps a negotiation open, retries the exact loss once and refreshes without another write", async () => {
  stubDialog();
  const user = userEvent.setup();
  const sent = { ...record, stage: "quote_sent", ...price(818100),
    sentPrice: { id: crypto.randomUUID(), amount_paise: 0, gst: "extra" as const } };
  vi.mocked(getEvent).mockResolvedValueOnce(sent).mockRejectedValueOnce(Error("offline")).mockResolvedValue({
    ...sent, stage: "lost", revision: 2, follow_ups: [],
    loss: { id: crypto.randomUUID(), previous_stage: "quote_sent", owner_staff_id: record.owner_staff_id,
      kind: "quote_declined", reason: "Other", note: "Plans changed",
      occurred_at: "2026-12-17T11:15Z", actor: { display_name: "Rep" }, amount_paise: 0, gst: "extra" },
  });
  const fetch = vi.fn().mockRejectedValueOnce(Error("timeout")).mockResolvedValueOnce(Response.json({ id: "saved" }));
  vi.stubGlobal("fetch", fetch);
  render(<EventPage />);
  const stage = await screen.findByRole("button", { name: "Quote sent" });
  await user.click(stage);
  expect(screen.getByText("Sample · ₹0 · Plus GST")).toBeTruthy();
  await user.click(screen.getByText("Cancel"));
  expect(document.activeElement).toBe(stage);
  await user.click(stage);
  await user.click(screen.getByText("No response"));
  expect(screen.queryByRole("radio")).toBeNull();
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();

  await user.click(stage);
  await user.click(screen.getByText("Quote declined"));
  const submit = screen.getByRole("button", { name: "Mark as lost" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  expect(screen.getAllByRole("radio")).toHaveLength(5);
  await user.click(screen.getByRole("radio", { name: "Other" }));
  const note = screen.getByLabelText("Reason · Required");
  await user.type(note, "   ");
  expect(submit.disabled).toBe(true);
  await user.type(note, "Plans changed");
  await user.dblClick(submit);
  const retry = await screen.findByText("Retry save");
  expect(fetch).toHaveBeenCalledOnce();
  expect((note as HTMLTextAreaElement).disabled).toBe(true);
  await user.click(retry);
  await screen.findByText(/Changes saved.*Couldn’t refresh/);
  await user.click(screen.getByText("Try again"));
  const card = within(await screen.findByRole("region", { name: "Loss details" }));
  expect(card.getByText("Plans changed")).toBeTruthy();
  expect(card.getByText("Offered · ₹0 · Plus GST")).toBeTruthy();
  expect(card.getByText(/Rep · 17 Dec 2026 · 4:45 pm/)).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0][1].body).toBe(fetch.mock.calls[1][1].body);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(["/api/crm/outcomes", "/api/crm/outcomes"]);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    event_id: sent.id, revision: 1, request_id: expect.any(String), quote_id: sent.sentPrice.id,
    decision: "declined", reason: "Other", note: "Plans changed",
  });
});

it("uses inquiry wording, discards the draft on Back and blocks duplicate taps on No response", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValue({ ...record, ...price(500000) });
  let finish!: (result: Response) => void;
  const fetch = vi.fn().mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
  vi.stubGlobal("fetch", fetch);
  render(<EventPage />);
  const stage = await screen.findByRole("button", { name: "New" });
  fireEvent.click(stage);
  expect(screen.queryByText("Quote declined")).toBeNull();
  fireEvent.click(screen.getByText("Inquiry declined"));
  fireEvent.click(screen.getByRole("radio", { name: "Date unavailable" }));
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  act(() => { router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm" }); });
  expect(forward).toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(getEvent).toHaveBeenCalledOnce();
  await waitFor(() => expect(stage.hasAttribute("disabled")).toBe(false));
  fireEvent.click(stage);
  fireEvent.click(screen.getByText("No response"));
  const submit = screen.getByText("Mark as lost");
  fireEvent.click(submit);
  fireEvent.click(submit);
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm" })).toBe(false);
  });
  expect(forward).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("dialog", { name: "No response" })).toBeTruthy();
  expect(getEvent).toHaveBeenCalledOnce();
  expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1].body)).toMatchObject({
    quote_id: null, decision: "no_response", reason: null, note: null,
  });
  await act(async () => finish(Response.json({ kind: "stale" }, { status: 409 })));
  await screen.findByText("Reload event");
  expect(screen.queryByText("Mark as lost")).toBeNull();
  expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toMatch(/reloading discards/i);
  await act(async () => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm" })).toBe(false);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(getEvent).toHaveBeenCalledTimes(2);
});

it.each([
  "Changed plans",
  "a".repeat(2000) + "\nNo calls until March.",
])("keeps the full note copyable when an Undo read changes the event (case %#)", async (draft) => {
  stubDialog();
  const user = userEvent.setup();
  const haldi = { ...record.functions[0], id: crypto.randomUUID(), name: "Haldi", position: 2 };
  const initial = {
    ...record,
    functions: [
      { ...record.functions[0], event_date: "2027-02-14", position: 1 },
      { ...haldi, event_date: "2027-02-12" },
    ],
  };
  const restored = Promise.withResolvers<EventRecord>();
  vi.mocked(getEvent)
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce({ ...initial, revision: 2, functions: initial.functions.slice(0, 1) })
    .mockReturnValueOnce(restored.promise);
  const post = vi.fn()
    .mockResolvedValueOnce(Response.json({ revision: 2 }))
    .mockResolvedValueOnce(Response.json({ revision: 3 }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await user.click(await screen.findByLabelText("Edit Haldi, function 1"));
  await user.click(screen.getByText("Delete"));
  await user.click(screen.getAllByRole("button", { name: "Delete" }).at(-1)!);
  await user.click(await screen.findByText("Undo"));
  await waitFor(() => expect(getEvent).toHaveBeenCalledTimes(3));
  await user.click(screen.getByRole("button", { name: "New" }));
  await user.click(screen.getByText("Inquiry declined"));
  await user.click(screen.getByRole("radio", { name: "Other" }));
  await user.click(screen.getByLabelText("Reason · Required"));
  await user.paste(draft);
  await act(async () => restored.resolve({
    ...initial,
    revision: 4,
    contacts: initial.contacts.map((contact) => ({
      ...contact, person: { ...contact.person, full_name: "Updated" },
    })),
    stage: "quote_sent",
    sentPrice: { id: crypto.randomUUID(), amount_paise: 500000, gst: null },
  }));
  const sheet = within(screen.getByRole("dialog", { name: "Inquiry declined" }));
  expect(sheet.getByText("Sample")).toBeTruthy();
  expect(sheet.getByRole("alert").textContent).toMatch(/reloading discards your changes/i);
  const note = sheet.getByLabelText("Reason · Required") as HTMLTextAreaElement;
  expect(note.readOnly).toBe(true);
  expect(note.disabled).toBe(false);
  note.select();
  expect(note.value.slice(note.selectionStart, note.selectionEnd)).toBe(draft);
  expect(sheet.queryByText("Mark as lost")).toBeNull();
  expect(sheet.getByText("Reload event")).toBeTruthy();
  expect(post).toHaveBeenCalledTimes(2);
});

it.each(["timeout", "unmount", "revision change"])("never posts when session lookup completes after %s", async (exit) => {
  stubDialog();
  const valid = await session.client.auth.getSession();
  const lookup = Promise.withResolvers<typeof valid>();
  const auth = vi.spyOn(session.client.auth, "getSession").mockReturnValueOnce(lookup.promise);
  const post = vi.fn();
  vi.stubGlobal("fetch", post);
  vi.useFakeTimers();
  const onPending = vi.fn();
  const sheet = (event: EventRecord) => (
    <QuoteOutcomeSheet event={event} onPending={onPending} onChanged={vi.fn()} onDismiss={vi.fn()} />
  );
  const view = render(sheet(record));
  fireEvent.click(screen.getByText("No response"));
  const save = screen.getByRole("button", { name: "Mark as lost" }) as HTMLButtonElement;
  fireEvent.click(save);
  expect(auth).toHaveBeenCalledOnce();
  expect(save.disabled).toBe(true);
  if (exit === "timeout") {
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(onPending).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("alert").textContent).toMatch(/sign-in/);
    expect(save.disabled).toBe(false);
  } else if (exit === "revision change") {
    view.rerender(sheet({ ...record, revision: 2 }));
  } else {
    view.unmount();
  }
  await act(async () => lookup.resolve(valid));
  expect(post).not.toHaveBeenCalled();
  if (exit === "revision change") expect(screen.getByText("Reload event")).toBeTruthy();
});

it("retries the exact timed-out POST even after a replacement quote arrives", async () => {
  stubDialog();
  vi.useFakeTimers();
  const sent = {
    ...record,
    stage: "quote_sent",
    sentPrice: { id: crypto.randomUUID(), amount_paise: 0, gst: "extra" as const },
  };
  const post = vi.fn()
    .mockReturnValueOnce(new Promise<Response>(() => {}))
    .mockResolvedValueOnce(Response.json({ id: "saved" }));
  vi.stubGlobal("fetch", post);
  const onChanged = vi.fn();
  const sheet = (event: EventRecord) => (
    <QuoteOutcomeSheet event={event} onPending={vi.fn()} onChanged={onChanged} onDismiss={vi.fn()} />
  );
  const view = render(sheet(sent));
  fireEvent.click(screen.getByText("No response"));
  await act(async () => { fireEvent.click(screen.getByText("Mark as lost")); });
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(post.mock.calls[0][1].signal.aborted).toBe(true);
  view.rerender(sheet({
    ...sent, revision: 2, sentPrice: { id: crypto.randomUUID(), amount_paise: 10000, gst: null },
  }));
  expect(screen.getByText("Sample · ₹0 · Plus GST")).toBeTruthy();
  await act(async () => { fireEvent.click(screen.getByText("Retry save")); });
  expect(onChanged).toHaveBeenCalledWith("saved");
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[1][1].body).toBe(post.mock.calls[0][1].body);
});

const lost = {
  ...record,
  stage: "lost",
  follow_ups: [],
  loss: {
    id: crypto.randomUUID(),
    previous_stage: "quote_sent",
    owner_staff_id: record.owner_staff_id,
    kind: "quote_declined",
    reason: "Price too high",
    note: "Review next month",
    occurred_at: "2026-12-17T11:15Z",
    actor: { display_name: "Rep" },
    amount_paise: 0,
    gst: "extra",
  },
} satisfies EventRecord;

async function openLostEvent() {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(lost);
  vi.mocked(listActiveStaff).mockResolvedValue([
    { id: lost.owner_staff_id, display_name: "Tejas", active: true, auth_user_id: "first-user" },
    { ...session.staff, active: true },
  ]);
  const post = vi.fn();
  vi.stubGlobal("fetch", post);
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  render(<EventPage />);
  const trigger = await screen.findByRole("button", { name: "Reopen" });
  async function open() {
    fireEvent.click(trigger);
    const date = await screen.findByLabelText("Reminder date");
    fireEvent.change(date, { target: { value: "2027-01-01" } });
    return screen.getByRole("button", { name: "Reopen inquiry" });
  }
  function back() {
    act(() => {
      expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm" })).toBe(false);
    });
    expect(forward).toHaveBeenCalled();
  }
  return { trigger, open, back, post };
}

it("cancels Reopen without refreshing, blocks Back during save and refreshes on uncertain Back", async () => {
  const { trigger, open, back, post } = await openLostEvent();
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(document.activeElement).toBe(trigger);
  await open();
  back();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(getEvent).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled();

  const response = Promise.withResolvers<Response>();
  post.mockReturnValueOnce(response.promise);
  fireEvent.click(await open());
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  back();
  expect(screen.getByRole("dialog", { name: "Reopen inquiry?" })).toBeTruthy();
  expect(getEvent).toHaveBeenCalledOnce();
  await act(async () => response.reject(Error("offline")));
  await screen.findByText("Retry reopening");
  vi.mocked(getEvent).mockResolvedValueOnce(lost);
  back();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(getEvent).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenCalledOnce();
});

it("keeps the loss draft through a failed refresh and requires review before reopening the updated event", async () => {
  const { open, post } = await openLostEvent();
  const latest = { ...lost, revision: 2, notes: "Parking confirmed" };
  vi.mocked(getEvent)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(latest)
    .mockResolvedValueOnce({ ...record, revision: 3, stage: "quote_sent" });
  post
    .mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ id: "saved" }));
  const submit = await open();
  const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  change("Event owner", session.staff.id);
  change("Who will follow up?", session.staff.id);
  fireEvent.click(screen.getByRole("radio", { name: "Send quote" }));
  change("Time (IST)", "12:25");
  change("Note · Optional", "Send the Saturday menu");
  fireEvent.click(submit);
  fireEvent.click(await screen.findByRole("button", { name: "Refresh event" }));
  const failed = await screen.findByText(/Couldn’t refresh.*draft/);
  expect(document.activeElement).toBe(failed);
  expect(screen.getByDisplayValue("Send the Saturday menu")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  const confirm = await screen.findByRole("checkbox", { name: /reviewed/i });
  const sheet = within(screen.getByRole("dialog"));
  expect(sheet.getByText(/Parking confirmed/)).toBeTruthy();
  expect(sheet.getByDisplayValue("12:25")).toBeTruthy();
  expect(sheet.getByDisplayValue("2027-01-01")).toBeTruthy();
  expect(sheet.getByDisplayValue("Send the Saturday menu")).toBeTruthy();
  const reopen = sheet.getByRole("button", { name: "Reopen inquiry" });
  expect(reopen.hasAttribute("disabled")).toBe(true);
  fireEvent.submit(reopen.closest("form")!);
  expect(post).toHaveBeenCalledOnce();
  fireEvent.click(confirm);
  expect(reopen.hasAttribute("disabled")).toBe(false);
  change("Note · Optional", "Send the Saturday menu after lunch");
  expect(reopen.hasAttribute("disabled")).toBe(true);
  fireEvent.click(confirm);
  fireEvent.click(reopen);
  await screen.findByText("Inquiry reopened");
  expect(post).toHaveBeenCalledTimes(2);
  const [before, after] = post.mock.calls.map(([, init]) => JSON.parse(init.body));
  expect(after.request_id).not.toBe(before.request_id);
  expect(after).toMatchObject({
    event_id: lost.id, revision: 2, loss_id: lost.loss.id, owner_staff_id: session.staff.id,
    item: {
      recipient_contact_id: lost.contacts[0].id, assignee_staff_id: session.staff.id,
      action: "send_quote", due_at: "2027-01-01T12:25+05:30", note: "Send the Saturday menu after lunch",
    },
  });
  expect(listActiveStaff).toHaveBeenCalledTimes(2);
});

it("shows the revised schedule and lets the rep inspect the saved details without losing the draft", async () => {
  const { open, post } = await openLostEvent();
  const latest = {
    ...lost,
    revision: 2,
    contacts: [{ ...lost.contacts[0], relationship: "Planner" }],
    functions: [{ ...lost.functions[0], event_date: "2027-02-19", start_time: "17:30:00", guest_count: 150 }],
  };
  vi.mocked(getEvent).mockResolvedValueOnce(latest);
  post.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  const submit = await open();
  fireEvent.change(screen.getByLabelText("Note · Optional"), { target: { value: "Check seating" } });
  fireEvent.click(submit);
  fireEvent.click(await screen.findByRole("button", { name: "Refresh event" }));
  const sheet = within(screen.getByRole("dialog"));
  const consent = (await sheet.findByRole("checkbox")) as HTMLInputElement;
  expect(sheet.getByRole("status").textContent).toContain("Reception · Fri 19 Feb 2027 · From 5:30 pm IST");
  expect(sheet.getByRole("status").textContent).toContain("Sample · Planner");
  expect((sheet.getByLabelText("Who should we contact?") as HTMLSelectElement).value).toBe("contact");
  const details = sheet.getByRole("button", { name: "Show updated event details" });
  fireEvent.click(details);
  expect(details.getAttribute("aria-expanded")).toBe("true");
  expect(sheet.getByText("150 guests")).toBeTruthy();
  expect(sheet.queryByRole("button", { name: /Edit/ })).toBeNull();
  fireEvent.click(sheet.getByRole("button", { name: "Hide event details" }));
  expect(sheet.queryByText("150 guests")).toBeNull();
  expect(sheet.getByDisplayValue("Check seating")).toBeTruthy();
  expect(consent.checked).toBe(false);
  expect(consent.disabled).toBe(false);
  expect(post).toHaveBeenCalledOnce();
});

it("reopens the reviewed loss and retries only the event read when the refresh fails", async () => {
  const { trigger, open, post } = await openLostEvent();
  vi.mocked(getEvent)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce({ ...record, stage: "quote_sent", revision: 2 });
  post.mockResolvedValueOnce(Response.json({ id: "saved", replayed: false }));
  const submit = await open();
  fireEvent.change(screen.getByLabelText("Who will follow up?"), { target: { value: session.staff.id } });
  fireEvent.click(submit);
  await screen.findByText("Inquiry reopened");
  await screen.findByText(/Changes saved.*Couldn’t refresh/);
  expect(trigger.hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(post).toHaveBeenCalledWith("/api/crm/reopen", expect.objectContaining({ method: "POST" }));
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    event_id: lost.id,
    revision: lost.revision,
    loss_id: lost.loss.id,
    owner_staff_id: lost.owner_staff_id,
    item: {
      assignee_staff_id: session.staff.id,
      recipient_contact_id: lost.contacts[0].id,
      due_at: "2027-01-01T10:00+05:30",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("button", { name: "Quote sent" });
  expect(screen.queryByRole("region", { name: "Loss details" })).toBeNull();
  expect(screen.getByRole("button", { name: /^Call Sample/ })).toBeTruthy();
  expect(getEvent).toHaveBeenCalledTimes(3);
  expect(post).toHaveBeenCalledOnce();
});

it("confirms an earlier save without claiming the inquiry is open after a later loss", async () => {
  const { open, post } = await openLostEvent();
  vi.mocked(getEvent).mockResolvedValueOnce({
    ...lost,
    revision: 3,
    loss: { ...lost.loss, id: crypto.randomUUID(), note: "Declined the revised offer" },
  });
  post.mockRejectedValueOnce(Error("timeout")).mockResolvedValueOnce(Response.json({ id: "saved", replayed: true }));
  fireEvent.click(await open());
  fireEvent.click(await screen.findByText("Retry reopening"));
  await screen.findByText("Earlier save confirmed");
  expect(screen.queryByText("Inquiry reopened")).toBeNull();
  await screen.findByText("Declined the revised offer");
  expect(screen.getByRole("button", { name: "Reopen" })).toBeTruthy();
  expect(post.mock.calls.map(([url]) => url)).toEqual(["/api/crm/reopen", "/api/crm/reopen"]);
  expect(post.mock.calls[1][1].body).toBe(post.mock.calls[0][1].body);
});

it("preserves unsaved inquiry and contact fields when Back closes a dropdown", async () => {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce({ ...record, form_number: "0095/Z" });
  vi.spyOn(history, "forward").mockImplementation(() => {});
  const back = () => act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
  });
  const page = (visible: boolean) => (
    <ModalVisibility.Provider value={visible}><EventPage /></ModalVisibility.Provider>
  );
  const view = render(page(true));
  function duringRecheck() {
    view.container.remove();
    view.rerender(page(false));
    back();
    document.body.append(view.container);
    view.rerender(page(true));
  }
  await userEvent.click(await screen.findByLabelText("Edit inquiry"));
  expect(screen.queryByLabelText(/form number/i)).toBeNull();
  expect(screen.queryByText("0095/Z")).toBeNull();
  await userEvent.type(screen.getByLabelText("Bride’s name"), "Meera");
  fireEvent.change(screen.getByLabelText("Date received"), { target: { value: "2026-12-14" } });
  const source = screen.getByRole("combobox", { name: "Inquiry source" });
  await userEvent.click(source);
  duringRecheck();
  expect(document.activeElement).toBe(source);
  expect(screen.getByRole("listbox")).toBeTruthy();
  back();
  expect(screen.queryByRole("listbox")).toBeNull();
  duringRecheck();
  expect(screen.getByDisplayValue("Meera")).toBeTruthy();
  expect(screen.getByDisplayValue("2026-12-14")).toBeTruthy();
  back();
  await userEvent.click(screen.getByLabelText("Edit contacts"));
  await userEvent.click(screen.getByLabelText("Edit Sample"));
  await userEvent.type(screen.getByLabelText("Full name"), " draft");
  await userEvent.click(screen.getByLabelText("Relationship or role"));
  expect(screen.getByRole("listbox")).toBeTruthy();
  back();
  expect(screen.queryByRole("listbox")).toBeNull();
  duringRecheck();
  expect(screen.getByDisplayValue("Sample draft")).toBeTruthy();
});

it("locks other section editors until an inline completion and its refresh settle", async () => {
  stubDialog();
  const saving = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn(() => saving.promise));
  const quoted = { ...record, ...price(105) };
  vi.mocked(getEvent).mockResolvedValueOnce(quoted).mockResolvedValue({ ...quoted, follow_ups: [], revision: 2 });
  render(<EventPage />);
  await expectQuote("₹1.05");
  await userEvent.click(await screen.findByLabelText("Complete Call Sample"));
  expect(screen.queryAllByRole("button", { name: /^₹1\.05/ })).toHaveLength(0);
  const pricing = screen.getByLabelText("Edit budget and quote");
  expect(pricing).toHaveProperty("disabled", true);
  expect(screen.getByLabelText("Edit inquiry")).toHaveProperty("disabled", true);
  await act(async () => saving.resolve(Response.json({ revision: 2 })));
  await screen.findByText("No reminders yet");
  expect(pricing).toHaveProperty("disabled", false);
  await expectQuote("₹1.05");
});

it.each([false, true])("offers the saved event only after successful navigation (opened %s)", async (opened) => {
  stubDialog();
  const post = vi.fn();
  vi.stubGlobal("fetch", post);
  vi.mocked(getEvent).mockResolvedValue(record);
  router.replace.mockResolvedValueOnce(opened);
  const mock = vi.spyOn(intake, "Intake").mockImplementation(() => <></>);
  const handoff: React.MutableRefObject<{ id: string; prompt: boolean } | undefined> = { current: undefined };
  const page = (child: React.ReactNode) => <SaveHandoff.Provider value={handoff}>{child}</SaveHandoff.Provider>;
  const view = render(page(<NewEventPage />));
  const result = mock.mock.lastCall![0].onSaved(record.id, true);
  if (opened) await result;
  else await expect(result).rejects.toThrow("Navigation cancelled");
  expect(router.replace).toHaveBeenCalledWith({ pathname: "/crm/event", query: { id: record.id } });
  if (!opened) expect(handoff.current).toBeUndefined();
  view.rerender(page(<EventPage />));
  await screen.findByText("Add reminder");
  expect(!!screen.queryByText("New reminder")).toBe(opened);
  if (opened) fireEvent.click(screen.getByText("Cancel"));
  expect(handoff.current).toBeUndefined();
  expect(post).not.toHaveBeenCalled();
});
