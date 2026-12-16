// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventPage from "../../pages/crm/event";
import { confirmSave } from "./intake/SaveConfirmation";
import { EventsView } from "./events/EventsView";
import { Workspace } from "./Workspace";
import { getEvent, listActiveStaff, type EventRecord } from "../../utils/lib/crm/reads";
import { listSearchContacts } from "../../utils/lib/crm/searchContacts";
import { listTimeline } from "../../utils/lib/crm/timeline";
import { rememberPosition } from "./events/returnPosition";
import { stubDialog } from "./ui/stubDialog";
const { router, session } = vi.hoisted(() => ({
  router: {
    query: { id: "12345678-0000-4567-b123-000000000001", from: "today" },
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
    recheck: vi.fn(),
    listVersion: 0,
  },
}));
vi.mock("../../utils/lib/crm/searchContacts", () => ({ listSearchContacts: vi.fn() }));
vi.mock("next/router", () => ({ useRouter: () => router }));
vi.mock("./session", () => ({ useCrmSession: () => session }));
vi.mock("../../utils/lib/crm/reads", () => ({ getEvent: vi.fn(), listActiveStaff: vi.fn() }));
vi.mock("../../utils/lib/crm/timeline", async (original) => ({
  ...(await original<typeof import("../../utils/lib/crm/timeline")>()),
  listTimeline: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  session.listVersion = 0;
  router.query.from = "today";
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
      id: "reminder",
      assignee_staff_id: "second",
      recipient_contact_id: "contact",
      assignee: { display_name: "Demo One" },
      action: "call",
      due_at: "2026-12-17T18:35:00Z",
    },
  ],
  owner_staff_id: "first",
  budget_paise: 0,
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
  await userEvent.click(await screen.findByText("Edit notes"));
  await userEvent.type(screen.getByRole("textbox"), "My draft");
  return fetch;
}

it("preserves a draft on conflict and confirms before returning to Today", async () => {
  const fetch = await edit("Other rep");
  vi.stubGlobal("confirm", () => false);
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.replace).not.toHaveBeenCalled();
  await userEvent.click(screen.getByText("Save notes"));
  await screen.findByText("Other rep");
  expect(screen.getByDisplayValue("My draft")).toBeTruthy();
  await userEvent.click(screen.getByText("Save notes"));
  await screen.findByText("Notes saved");
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ id: record.id, revision: 2, notes: "My draft" });
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.replace).toHaveBeenCalledWith("/crm");
});
it("recognizes a committed retry without another revision", async () => {
  const fetch = await edit("My draft");
  await userEvent.click(screen.getByText("Save notes"));
  await screen.findByText("Notes saved");
  expect(fetch).toHaveBeenCalledOnce();
});
it("checks approval on empty, refreshes on return and shows undated events and opens manual entry alongside the paper guide", async () => {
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
  expect(session.recheck).toHaveBeenCalledOnce();
  session.listVersion++;
  rerender(<Workspace tab="events" />);
  await screen.findByText("Date pending");
  await userEvent.click(screen.getByLabelText("Add event"));
  await userEvent.click(screen.getByText("Scan a paper form"));
  await screen.findByText(/Keep both sides/);
  await userEvent.click(screen.getByText("Enter details"));
  expect(router.push).toHaveBeenCalledWith("/crm/new");
});

it("reads the saved owner and assigned reminder with its recipient and India date", async () => {
  vi.mocked(getEvent).mockResolvedValueOnce(record);
  render(<EventPage />);
  await screen.findByText("Tejas");
  expect(screen.getByText(/Sample · Demo One/).textContent).toContain("18 Dec 2026 · 12:05 am IST");
  expect(screen.getByText("+919876543210")).toBeTruthy();
  for (const label of ["From 6:00 pm", "0", "₹0"]) expect(screen.getByText(label)).toBeTruthy();
});

it("offers the exact saved event once and only to the saving rep", async () => {
  session.recheck.mockResolvedValue(true);
  vi.mocked(listTimeline).mockResolvedValue([]);
  confirmSave("rep", record.id);
  const view = render(<Workspace tab="events" />, { wrapper: EventsView });
  await screen.findByText("No events yet");
  await userEvent.click(screen.getByText("Open"));
  expect(router.push).toHaveBeenCalledWith({ pathname: "/crm/event", query: { id: record.id } });
  view.unmount();
  confirmSave("someone else", record.id);
  render(<Workspace tab="events" />, { wrapper: EventsView });
  await screen.findByText("No events yet");
  expect(screen.queryByText("Event saved")).toBeNull();
  expect(listTimeline).toHaveBeenCalledTimes(2);
});

it("refreshes only the read after a committed edit and a failed reload", async () => {
  stubDialog();
  const event = { ...record, contacts: [{ ...record.contacts[0], id: router.query.id }] };
  vi.mocked(getEvent)
    .mockResolvedValueOnce(event)
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce({
      ...event,
      revision: 2,
      contacts: [{ ...event.contacts[0], person: { ...event.contacts[0].person, full_name: "Revised" } }],
    });
  const post = vi.fn().mockResolvedValue(Response.json({ revision: 2 }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.click(await screen.findByRole("button", { name: "Edit contact" }));
  const name = screen.getByLabelText("Full name");
  await userEvent.clear(name);
  await userEvent.type(name, "Revised");
  await userEvent.click(screen.getByText("Save changes"));
  await screen.findByText(/Changes saved. Couldn’t refresh/);
  expect(document.activeElement).toBe(screen.getByRole("alert"));
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("heading", { name: "Revised" });
  expect(post).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit contact" }));
  expect(getEvent).toHaveBeenCalledTimes(3);
});

const afterFollowUp = {
  ...record,
  revision: 3,
  notes: "Other rep confirmed the venue",
  follow_ups: [{ ...record.follow_ups[0], note: "Call after lunch" }],
};

async function editFollowUp() {
  stubDialog();
  vi.mocked(getEvent).mockResolvedValueOnce(record).mockResolvedValueOnce(record);
  vi.mocked(listActiveStaff).mockResolvedValueOnce([
    { id: "second", display_name: "Demo One", active: true, auth_user_id: "other" },
  ]);
  const post = vi.fn().mockResolvedValueOnce(Response.json({ revision: 2 }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.click(await screen.findByRole("button", { name: /Sample · Demo One/ }));
  await userEvent.type(await screen.findByLabelText("Note · Optional"), "Call after lunch");
  return post;
}

it("waits for the follow-up refresh before editing notes and saves against the latest revision", async () => {
  const post = await editFollowUp();
  const refresh = Promise.withResolvers<EventRecord>();
  vi.mocked(getEvent).mockReturnValueOnce(refresh.promise);
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Refreshing event…");
  expect(post).toHaveBeenCalledWith("/api/crm/follow-ups", expect.objectContaining({ method: "POST" }));
  expect(screen.getByRole("button", { name: "Edit notes" }).hasAttribute("disabled")).toBe(true);

  await act(async () => refresh.resolve(afterFollowUp));
  await userEvent.click(screen.getByRole("button", { name: "Edit notes" }));
  const notes = screen.getByLabelText("Your notes");
  expect(notes).toBe(screen.getByDisplayValue(afterFollowUp.notes));
  await userEvent.type(notes, " today");
  post.mockResolvedValueOnce(Response.json({ revision: 4 }));
  await userEvent.click(screen.getByRole("button", { name: "Save notes" }));
  await screen.findByText("Notes saved");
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
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Couldn’t refresh");
  expect(session.recheck).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Edit notes" }).hasAttribute("disabled")).toBe(true);
  expect(getEvent).toHaveBeenCalledTimes(3);
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByText("Call after lunch");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(getEvent).toHaveBeenCalledTimes(4);
  expect(post).toHaveBeenCalledOnce();
});

it("asks once before discarding notes on Back to Events", async () => {
  router.query.from = "events";
  rememberPosition({ staffId: "rep", id: record.id, top: 0, offset: 0, month: "pending" });
  await edit("Another rep");
  const confirm = vi.fn(() => true);
  vi.stubGlobal("confirm", confirm);
  router.back.mockImplementation(() => router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" }));
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.back).toHaveBeenCalledOnce();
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
  const event = { ...record, estimatePaise: null, visit: null, ownerPhotoUrl: null };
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
  await screen.findByText("Loading events…");
  await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
  await screen.findByText("Sample");
  expect(document.activeElement).toBe(screen.getByRole("searchbox"));
  expect(sessionStorage.getItem("crm-events-position")).toBeNull();
});

it("rechecks once without a second contact read for an empty CRM", async () => {
  stubDialog();
  session.recheck.mockResolvedValue(true);
  vi.mocked(listTimeline).mockResolvedValue([]);
  render(<Workspace tab="events" />, { wrapper: EventsView });
  await screen.findByText("No events yet");
  session.recheck.mockClear();
  await userEvent.type(screen.getByRole("searchbox"), "n");
  await screen.findByText("No events yet");
  expect(session.recheck).toHaveBeenCalledOnce();
  expect(listSearchContacts).not.toHaveBeenCalled();
});
