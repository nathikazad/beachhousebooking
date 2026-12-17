// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { stubDialog } from "../ui/stubDialog";
import EventPage from "../../../pages/crm/event";
import { PROGRESS_LIMIT } from "../../../utils/lib/crm/contracts";
import { getEvent, type EventRecord } from "../../../utils/lib/crm/reads";
import { readProgress, sendProgress } from "../../../utils/lib/crm/progress";

const { router, session } = vi.hoisted(() => ({
  router: {
    query: { id: "12345678-0000-4567-b123-000000000001", from: "today" },
    isReady: true,
    asPath: "/crm/event",
    replace: vi.fn(),
    beforePopState: vi.fn(),
  },
  session: {
    client: {
      auth: {
        getSession: async () => ({ data: { session: { user: { id: "test" }, access_token: "fixture" } } }),
      },
    },
    staff: { id: "rep", auth_user_id: "test", display_name: "Rep" },
    recheck: vi.fn(),
  },
}));
vi.mock("next/router", () => ({ useRouter: () => router }));
vi.mock("../bookings/request", () => ({
  readLinks: async () => ({
    links: [], covered: [], review: "fixture", actions: { f: "complete" }, availability: {},
  }),
}));
vi.mock("../photos/requests", () => ({ requestPhotos: async () => Response.json([]) }));
vi.mock("../session", () => ({ useCrmSession: () => session }));
vi.mock("../../../utils/lib/crm/reads", () => ({
  getEvent: vi.fn(),
  listActiveStaff: vi.fn(),
  assertCurrentStaff: vi.fn(),
}));
vi.mock("../../../utils/lib/crm/visits", async (load) => ({
  ...(await load<typeof import("../../../utils/lib/crm/visits")>()),
  readVisits: async () => [],
  changedVisitRevision: async () => null,
}));
vi.mock("../../../utils/lib/crm/appointments", () => ({ readAppointments: async () => [] }));
vi.mock("../../../utils/lib/crm/progress", () => ({ readProgress: vi.fn(), sendProgress: vi.fn() }));

const confirm = vi.fn(() => false);
const send = vi.mocked(sendProgress);
const back = () => router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm" });
const reloadBlocked = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const field = () => screen.getByRole("textbox", { name: "Private update for staff" });
const headerBack = () => fireEvent.click(screen.getByRole("button", { name: "Back" }));

const event = {
  id: router.query.id,
  revision: 1,
  stage: "new_inquiry",
  contacts: [{ id: "contact", person: { full_name: "Sample", phone_e164: "+919876543210" } }],
  owner_staff_id: session.staff.id,
  owner: { display_name: "Rep" },
  follow_ups: [],
  functions: [{ id: "f", name: "Wedding", event_date: null }],
  budget_paise: null,
  estimate_paise: 32500001,
  next_promise: null,
  received_on: "2026-12-17",
  channel: "call",
  notes: null,
} as unknown as EventRecord;

beforeEach(async () => {
  vi.stubGlobal("confirm", confirm);
  vi.spyOn(history, "forward").mockImplementation(() => {});
  vi.mocked(getEvent).mockResolvedValue(event);
  vi.mocked(readProgress).mockResolvedValue({ history: [], names: new Map() });
  render(<EventPage />);
  fireEvent.click(await screen.findByRole("tab", { name: "Progress updates" }));
  await screen.findByText("No updates yet.");
  fireEvent.change(field(), { target: { value: "Call tomorrow" } });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("guards both drafts with one prompt even when progress is hidden", () => {
  expect(reloadBlocked()).toBe(true);
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  fireEvent.click(screen.getByText("Edit notes"));
  fireEvent.change(screen.getByLabelText("Your notes"), { target: { value: "New notes" } });
  headerBack();
  expect(confirm).toHaveBeenCalledOnce();
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/notes.*progress/));
  expect(router.replace).not.toHaveBeenCalled();
  confirm.mockReturnValueOnce(true);
  headerBack();
  expect(router.replace).toHaveBeenCalledWith("/crm");
});

it("protects an over-limit draft when leaving the event or switching tabs", () => {
  const draft = "x".repeat(PROGRESS_LIMIT) + "💬";
  fireEvent.change(field(), { target: { value: draft } });
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  expect(reloadBlocked()).toBe(true);
  headerBack();
  expect(confirm).toHaveBeenCalledWith("Discard the progress draft?");
  expect(router.replace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  expect(screen.getByDisplayValue(draft)).toBe(field());
  expect(screen.getByRole("button", { name: "Post update" }).hasAttribute("disabled")).toBe(true);
});

it("keeps the same request after cancelling Back and releases both guards on confirmation", async () => {
  const pending = Promise.withResolvers<"saved">();
  send.mockResolvedValueOnce("uncertain").mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole("button", { name: "Post update" }));
  await screen.findByText(/Couldn’t confirm the update/);
  expect(screen.getByDisplayValue("Call tomorrow")).toBe(field());
  const tooLong = "x".repeat(PROGRESS_LIMIT + 1);
  fireEvent.change(field(), { target: { value: tooLong } });
  expect(screen.getByRole("button", { name: "Retry update" }).hasAttribute("disabled")).toBe(true);
  fireEvent.submit(field().closest("form")!);
  expect(send).toHaveBeenCalledOnce();
  expect(screen.getByText(/Couldn’t confirm the update/)).toBeTruthy();
  expect(back()).toBe(false);
  expect(history.forward).toHaveBeenCalledOnce();
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("may already be saved"));
  expect(screen.getByDisplayValue(tooLong)).toBe(field());
  fireEvent.change(field(), { target: { value: "" } });
  expect(reloadBlocked()).toBe(true);
  expect(back()).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(2);
  fireEvent.change(field(), { target: { value: "Call tomorrow" } });
  fireEvent.click(screen.getByRole("button", { name: "Retry update" }));
  expect(send.mock.calls[1][2]).toEqual(send.mock.calls[0][2]);
  expect(send.mock.calls[1][2].request_id).toEqual(expect.any(String));
  expect(back()).toBe(false);
  headerBack();
  expect(router.replace).not.toHaveBeenCalled();
  expect(reloadBlocked()).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(2);
  await act(async () => pending.resolve("saved"));
  expect(reloadBlocked()).toBe(false);
  expect(back()).toBe(true);
  headerBack();
  expect(router.replace).toHaveBeenCalledWith("/crm");
  expect(confirm).toHaveBeenCalledTimes(2);
});

it("still warns after clearing a rejected update and allows an explicit discard", async () => {
  send.mockResolvedValueOnce("stale");
  fireEvent.click(screen.getByRole("button", { name: "Post update" }));
  await screen.findByText(/Your update wasn’t posted/);
  fireEvent.change(field(), { target: { value: "" } });
  expect(reloadBlocked()).toBe(true);
  confirm.mockReturnValueOnce(true);
  expect(back()).toBe(true);
  expect(confirm).toHaveBeenCalledOnce();
  expect(history.forward).not.toHaveBeenCalled();
});

it("protects a hidden progress draft when the pricing editor has no changes", async () => {
  stubDialog();
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  fireEvent.click(screen.getByRole("button", { name: "Edit budget and quote" }));
  expect(await screen.findByRole("dialog", { name: "Budget and quote" })).toBeTruthy();
  expect(reloadBlocked()).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  expect(screen.getByDisplayValue("Call tomorrow")).toBe(field());
});

it("dismisses the Booking sheet before guarding a hidden progress draft", async () => {
  stubDialog();
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  fireEvent.click(await screen.findByRole("button", { name: "Check availability" }));
  await screen.findByText("Wedding · Missing details");
  expect(reloadBlocked()).toBe(true);
  act(() => {
    expect(back()).toBe(false);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(confirm).not.toHaveBeenCalled();
  expect(back()).toBe(false);
  expect(confirm).toHaveBeenCalledWith("Discard the progress draft?");
  fireEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  expect(screen.getByDisplayValue("Call tomorrow")).toBe(field());
});

it("keeps Back in a pending quote and recovers a failed event refresh without another write", async () => {
  stubDialog();
  const save = Promise.withResolvers<Response>();
  const refresh = Promise.withResolvers<EventRecord>();
  const quote = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        kind: "preview",
        amount: "₹3,25,000.01",
        terms: [{ label: "Tax", value: "GST included" }],
        fingerprint: "a".repeat(64),
      }),
    )
    .mockReturnValueOnce(save.promise);
  vi.stubGlobal("fetch", quote);
  vi.mocked(getEvent)
    .mockReturnValueOnce(refresh.promise)
    .mockResolvedValueOnce({ ...event, revision: 2, stage: "quote_sent" });
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  const trigger = screen.getByRole("button", { name: "Mark quote as sent" });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("button", { name: "Mark as sent" }));
  await waitFor(() => expect(quote).toHaveBeenCalledTimes(2));
  act(() => {
    expect(back()).toBe(false);
  });
  expect(history.forward).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(getEvent).toHaveBeenCalledTimes(1);

  await act(async () => save.resolve(Response.json({ kind: "saved", id: "receipt", replayed: false })));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Refreshing event…")).toBeTruthy();
  expect(trigger.hasAttribute("disabled")).toBe(true);
  await act(async () => refresh.reject(new Error()));
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("Changes saved. Couldn’t refresh");
  expect(document.activeElement).toBe(alert);
  expect(trigger.hasAttribute("disabled")).toBe(true);
  fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
  const revised = await screen.findByRole("button", { name: "Record revised quote" });
  await waitFor(() => expect(document.activeElement).toBe(revised));
  expect(getEvent).toHaveBeenCalledTimes(3);
  expect(quote.mock.calls.map(([, init]) => JSON.parse(init.body).mode)).toEqual(["preview", "confirm"]);

  vi.mocked(readProgress).mockResolvedValueOnce({
    names: new Map([[session.staff.id, "Rep"]]),
    history: [
      {
        id: "receipt",
        event_id: event.id,
        actor_staff_id: session.staff.id,
        occurred_at: "2026-12-17T12:00:00Z",
        kind: "quote_sent",
        details: { amount_paise: event.estimate_paise, terms: "Tax · GST included" },
      },
    ],
  });
  fireEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  const historyPanel = within(screen.getByRole("region", { name: "Event history in India time" }));
  await historyPanel.findByText("Quote sent");
  expect(historyPanel.getByText("Rep · ₹3,25,000.01 · Tax · GST included")).toBeTruthy();
  expect(screen.getByDisplayValue("Call tomorrow")).toBe(field());
});

const note = {
  id: "note",
  event_id: event.id,
  actor_staff_id: session.staff.id,
  occurred_at: "2026-12-17T10:00:00Z",
  kind: "progress_note",
  details: { body: "Call tomorrow" },
};
const names = new Map([[session.staff.id, "Rep"], ["second", "Lee"]]);

it("keeps a returning caller’s notes and roles on their own full history entry", async () => {
  const added = {
    ...note,
    id: "inquiry",
    kind: "inquiry_added",
    actor_staff_id: "second",
    details: {
      inquiry: { form_number: "0054-B", notes: "Garden entrance\nKeep the path clear", budget_paise: 987654 },
      reported_roles: [{ contact_id: "contact", relationship: "Planner", responsibilities: "Book rehearsal" }],
    },
  };
  vi.mocked(readProgress).mockResolvedValue({ names, history: [added, note] });
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  const preview = await screen.findByText("Inquiry added");
  expect(preview.parentElement?.textContent).toContain("Lee added another inquiry. · Form number · 0054-B");
  expect(screen.queryByText(/Garden entrance|Book rehearsal|Planner/)).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  const timeline = within(screen.getByRole("region", { name: "Event history in India time" }));
  const [inquiry, progress] = await timeline.findAllByRole("listitem");
  expect(within(inquiry).getByText("Inquiry added")).toBeTruthy();
  expect(inquiry.textContent).toContain("Lee added another inquiry. · Form number · 0054-B");
  expect(inquiry.textContent).toContain("Garden entrance\nKeep the path clear");
  expect(inquiry.textContent).toMatch(/Sample[\s\S]*Planner/);
  expect(inquiry.textContent).not.toContain("Book rehearsal");
  expect(inquiry.textContent).not.toMatch(/Call tomorrow|987654|919876/);
  expect(progress.textContent).toContain("Call tomorrow");
  expect(progress.textContent).not.toMatch(/Garden entrance|Book rehearsal/);
  expect(screen.getByDisplayValue("Call tomorrow")).toBe(field());
  expect(getEvent).toHaveBeenCalledOnce();
});

const linked = {
  ...note, id: "link", kind: "inquiry_added",
  details: { revision: 2, contact_ids: ["new-contact"] },
};

it.each([3, 4])("resolves a newly linked contact’s role at event revision %i", async (revision) => {
  const reported = {
    ...note, id: "report", kind: "inquiry_added", occurred_at: "2026-12-17T11:00:00Z",
    details: {
      revision: 3, contact_ids: [],
      reported_roles: [{ contact_id: "new-contact", relationship: "Planner" }],
    },
  };
  const correction = {
    ...note, id: "correction", kind: "contact_edited", occurred_at: "2026-12-17T12:00:00Z",
    details: { revision: 4, contact_id: "new-contact", name: "Maya", full_name: "Maya Shah" },
  };
  const draft = field();
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  const fresh = Promise.withResolvers<Awaited<ReturnType<typeof readProgress>>>();
  vi.mocked(readProgress)
    .mockResolvedValueOnce({ names, history: [linked, reported] })
    .mockReturnValueOnce(fresh.promise);
  const refresh = Promise.withResolvers<EventRecord>();
  vi.mocked(getEvent).mockReturnValueOnce(refresh.promise);
  fireEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  const timeline = within(screen.getByRole("region", { name: "Event history in India time" }));
  await waitFor(() => expect(getEvent).toHaveBeenCalledTimes(2));
  expect(timeline.getByText("No updates yet.")).toBeTruthy();
  const contact = {
    ...event.contacts[0], id: "new-contact", is_primary: false,
    person: { ...event.contacts[0].person, full_name: revision === 3 ? "Maya" : "Maya Shah", phone_e164: "+919876543211" },
  };
  await act(async () => refresh.resolve({ ...event, revision, contacts: [...event.contacts, contact] }));
  // The correction may have committed after the first history read.
  expect(timeline.getByText("No updates yet.")).toBeTruthy();
  await act(async () => fresh.resolve({
    names, history: revision === 3 ? [linked, reported] : [linked, reported, correction],
  }));
  expect(timeline.getByText("Maya").closest("dd")?.textContent).toContain("Planner");
  expect(timeline.queryByText(/Contact name unavailable|Maya Shah/)).toBeNull();
  expect(screen.getByDisplayValue("Call tomorrow")).toBe(draft);
  expect(getEvent).toHaveBeenCalledTimes(2);
});

it("retries an outdated contact read and cancels the retry when Progress is hidden", async () => {
  const draft = field();
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  vi.mocked(readProgress).mockResolvedValue({ names, history: [linked] });
  const retry = Promise.withResolvers<EventRecord>();
  vi.mocked(getEvent).mockResolvedValueOnce(event).mockReturnValueOnce(retry.promise);
  fireEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  const button = await screen.findByText("Retry loading");
  expect(screen.getByText("No updates yet.")).toBeTruthy();
  fireEvent.click(button);
  await waitFor(() => expect(getEvent).toHaveBeenCalledTimes(3));
  const signal = vi.mocked(getEvent).mock.calls[2][2]!;
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  expect(signal.aborted).toBe(true);
  await act(async () => retry.reject(Error("offline")));
  expect(screen.queryByText("Retry loading")).toBeNull();
  expect(screen.getByDisplayValue("Call tomorrow")).toBe(draft);
});

it("refreshes recent activity when a post finishes after leaving Progress", async () => {
  const pending = Promise.withResolvers<"saved">();
  send.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole("button", { name: "Post update" }));
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  await screen.findByText("No updates yet.");
  vi.mocked(readProgress).mockResolvedValue({ names, history: [note] });
  await act(async () => pending.resolve("saved"));
  expect(await screen.findByText(/· Call tomorrow/)).toBeTruthy();
  expect(vi.mocked(readProgress).mock.calls.at(-1)?.[4]).toBe("recent");
});

it("retries the preview, reconciles newer ownership and shows the newest update first", async () => {
  const newer = {
    names,
    revision: 2,
    history: [
      note,
      { ...note, id: "transfer", occurred_at: "2026-12-17T11:00:00Z", kind: "owner_changed",
        details: { owner_staff_id: "second", revision: 2 } },
    ],
  };
  vi.mocked(readProgress).mockRejectedValueOnce(Error("offline")).mockResolvedValue(newer);
  vi.mocked(getEvent).mockResolvedValue({ ...event, revision: 2, owner_staff_id: "second", owner: { display_name: "Lee" } });
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  fireEvent.click(await screen.findByText("Retry updates"));
  await screen.findByRole("button", { name: "Change event owner, currently Lee" });
  const transfer = await screen.findByText("Owner changed");
  expect(transfer.parentElement?.textContent).toContain("Rep assigned this event to Lee.");
  expect(transfer.closest("div")?.querySelector("time")?.textContent).toContain("IST");
  expect(transfer.compareDocumentPosition(screen.getByText(/· Call tomorrow/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  expect(screen.getByDisplayValue("Call tomorrow")).toBe(field());
});
