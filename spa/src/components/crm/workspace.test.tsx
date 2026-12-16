// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventPage from "../../pages/crm/event";
import { confirmSave } from "./intake/SaveConfirmation";
import { Workspace } from "./Workspace";
import { getEvent, type EventRecord } from "../../utils/lib/crm/reads";
import { listEvents } from "../../utils/lib/crm/workspace";
import { stubDialog } from "./ui/stubDialog";
const { router, session } = vi.hoisted(() => ({
  router: {
    query: { id: "12345678-0000-4567-b123-000000000001", from: "today" },
    replace: vi.fn(),
    push: vi.fn(),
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
vi.mock("../../utils/lib/crm/reads", () => ({ getEvent: vi.fn() }));
vi.mock("../../utils/lib/crm/workspace", async (original) => ({
  ...(await original<typeof import("../../utils/lib/crm/workspace")>()),
  listEvents: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  session.listVersion = 0;
});
const record = {
  id: router.query.id,
  revision: 1,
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
  estimate_paise: null,
  next_promise: null,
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
  vi.mocked(listEvents)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      { ...record, stage: "new_inquiry", functions: [{ name: "Wedding", event_date: null }] },
    ]);
  const { rerender } = render(<Workspace tab="events" />);
  await screen.findByText("No events yet");
  expect(session.recheck).toHaveBeenCalledOnce();
  session.listVersion++;
  rerender(<Workspace tab="events" />);
  await screen.findByText("Date pending");
  expect(screen.getByText("No quote yet")).toBeTruthy();
  expect(screen.queryByText(/₹/)).toBeNull();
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
  vi.mocked(listEvents).mockResolvedValue([]);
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
  expect(listEvents).toHaveBeenCalledTimes(2);
});

it("refreshes saved pricing in place, recovering a failed read without repeating the write", async () => {
  stubDialog();
  vi.mocked(getEvent)
    .mockResolvedValueOnce(record)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ...record, estimate_paise: 12500000, revision: 2 });
  const post = vi.fn().mockResolvedValueOnce(Response.json({ revision: 2 }));
  vi.stubGlobal("fetch", post);
  render(<EventPage />);
  await userEvent.click(await screen.findByLabelText("Edit budget and quote"));
  await userEvent.type(screen.getByLabelText("Quoted amount (₹)"), "125000");
  await userEvent.click(screen.getByText("Done"));
  const reload = await screen.findByText("Reload event");
  const trigger = screen.getByLabelText("Edit budget and quote");
  expect(document.activeElement).toBe(trigger);
  await userEvent.click(trigger);
  expect(screen.queryByRole("dialog")).toBeNull();
  await userEvent.click(reload);
  expect(await screen.findByText("₹1,25,000")).toBeTruthy();
  expect(post).toHaveBeenCalledOnce();
  expect(router.replace).not.toHaveBeenCalled();
});
