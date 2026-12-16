// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventPage from "../../pages/crm/event";
import { EventsView } from "./events/EventsView";
import { Workspace } from "./Workspace";
import { getEvent, type EventRecord } from "../../utils/lib/crm/reads";
import { listEvents } from "../../utils/lib/crm/workspace";
import { stubDialog } from "./ui/stubDialog";
const { router, session } = vi.hoisted(() => ({
  router: {
    query: { id: "12345678-0000-4567-b123-000000000001", from: "today" },
    replace: vi.fn(),
    isReady: true,
    beforePopState: vi.fn(),
  },
  session: {
    client: {
      auth: {
        getSession: async () => ({ data: { session: { access_token: "fixture", user: { id: "test" } } } }),
      },
    },
    staff: { auth_user_id: "test", display_name:"Rep" },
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
  contacts: [{ person: { full_name: "Sample" } }],
  owner: { display_name: "Thejas" },
  functions: [],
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
it("checks approval on empty, refreshes on return and shows undated events and both guides", async () => {
  stubDialog();
  session.recheck.mockResolvedValue(true);
  vi.mocked(listEvents)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      { ...record, stage: "new_inquiry", functions: [{ name: "Wedding", event_date: null }] },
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
  await screen.findByText(/Note the customer/);
});
