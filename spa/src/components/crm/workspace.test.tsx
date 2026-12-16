// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventPage from "../../pages/crm/event";
import { confirmSave } from "./intake/SaveConfirmation";
import { Workspace } from "./Workspace";
import { getEvent, listActiveStaff, type EventRecord } from "../../utils/lib/crm/reads";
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
  vi.restoreAllMocks();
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
  const { rerender } = render(<Workspace tab="events" />);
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
  expect(screen.getByRole("link", { name: "Call Sample" }).getAttribute("href")).toBe("tel:+919876543210");
  for (const label of ["From 6:00 pm", "0", "₹0"]) expect(screen.getByText(label)).toBeTruthy();
});

it("offers the exact saved event once and only to the saving rep", async () => {
  session.recheck.mockResolvedValue(true);
  vi.mocked(listTimeline).mockResolvedValue([]);
  confirmSave("rep", record.id);
  const view = render(<Workspace tab="events" />);
  await screen.findByText("No events yet");
  await userEvent.click(screen.getByText("Open"));
  expect(router.push).toHaveBeenCalledWith({ pathname: "/crm/event", query: { id: record.id } });
  view.unmount();
  confirmSave("someone else", record.id);
  render(<Workspace tab="events" />);
  await screen.findByText("No events yet");
  expect(screen.queryByText("Event saved")).toBeNull();
  expect(listTimeline).toHaveBeenCalledTimes(2);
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
  const post = vi.fn((_url: string, { signal }: { signal: AbortSignal }) =>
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
  follow_ups: [{ ...record.follow_ups[0], note: "Call after lunch" }],
};

it("does not return focus to a cancelled contact edit when Next steps refreshes", async () => {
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
  await userEvent.click(screen.getByRole("button", { name: /Sample · Demo One/ }));
  await userEvent.click(await screen.findByText("Refresh event"));
  await screen.findByText("Call after lunch");
  expect(document.activeElement).not.toBe(trigger);
});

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
    render(<Workspace tab="events" />);
  });
  expect(screen.getByText("December 2026")).toBeTruthy();
  act(() => {
    vi.advanceTimersByTime(30000);
  });
  expect(screen.getByText("Past · December 2026")).toBeTruthy();
  expect(listTimeline).toHaveBeenCalledOnce();
});
