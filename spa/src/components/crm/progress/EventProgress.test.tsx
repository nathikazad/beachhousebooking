// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { stubDialog } from "../ui/stubDialog";
import EventPage from "../../../pages/crm/event";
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
    client: {},
    staff: { id: "rep", auth_user_id: "test", display_name: "Rep" },
    recheck: vi.fn(),
  },
}));
vi.mock("next/router", () => ({ useRouter: () => router }));
vi.mock("../bookings/request", () => ({ readLinks: async () => ({ links: [], covered: [] }) }));
vi.mock("../photos/requests", () => ({ requestPhotos: async () => Response.json([]) }));
vi.mock("../session", () => ({ useCrmSession: () => session }));
vi.mock("../../../utils/lib/crm/reads", () => ({ getEvent: vi.fn(), listActiveStaff: vi.fn() }));
vi.mock("../../../utils/lib/crm/progress", () => ({ readProgress: vi.fn(), sendProgress: vi.fn() }));

const confirm = vi.fn(() => false);
const send = vi.mocked(sendProgress);
const back = () => router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm" });
const reloadBlocked = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const field = () => screen.getByRole("textbox", { name: "Private update for staff" });
const headerBack = () => fireEvent.click(screen.getByRole("button", { name: "Back" }));

beforeEach(async () => {
  vi.stubGlobal("confirm", confirm);
  vi.spyOn(history, "forward").mockImplementation(() => {});
  vi.mocked(getEvent).mockResolvedValue({
    id: router.query.id,
    revision: 1,
    stage: "new_inquiry",
    contacts: [{ id: "contact", person: { full_name: "Sample", phone_e164: "+919876543210" } }],
    owner_staff_id: session.staff.id,
    owner: { display_name: "Rep" },
    follow_ups: [],
    functions: [{ id: "f", name: "Wedding", event_date: null }],
    budget_paise: null,
    estimate_paise: null,
    next_promise: null,
    received_on: "2026-12-17",
    channel: "call",
    notes: null,
  } as unknown as EventRecord);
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

it("keeps the same request after cancelling Back and releases both guards on confirmation", async () => {
  const pending = Promise.withResolvers<"saved">();
  send.mockResolvedValueOnce("uncertain").mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole("button", { name: "Post update" }));
  await screen.findByText(/Couldn’t confirm the update/);
  expect(back()).toBe(false);
  expect(history.forward).toHaveBeenCalledOnce();
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("may already be saved"));
  expect(screen.getByDisplayValue("Call tomorrow")).toBe(field());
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
  fireEvent.click(screen.getByRole("button", { name: "Prepare a hold in Booking" }));
  await screen.findByRole("link", { name: /Open Booking/ });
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
