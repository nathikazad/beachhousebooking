// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventPage from "../../../pages/crm/event";
import { getCurrentStaff, getEvent, type EventRecord } from "../../../utils/lib/crm/reads";
import CrmApp from "../session";
import { stubDialog } from "../ui/stubDialog";

const router = vi.hoisted(() => ({
  query: { id: "12345678-0000-4567-b123-000000000001" },
  asPath: "/crm/event",
  isReady: true,
  beforePopState: vi.fn(),
}));
vi.mock("next/router", () => ({ useRouter: () => router }));
vi.mock("../photos/requests", () => ({ requestPhotos: async () => Response.json([]) }));
vi.mock("../../../utils/lib/crm/reads", () => ({ getCurrentStaff: vi.fn(), getEvent: vi.fn() }));
vi.mock("../../../utils/lib/crm/browser", () => {
  const session = { user: { id: "user" }, access_token: "fixture" };
  const auth = {
    onAuthStateChange(callback: (event: string, value: typeof session) => void) {
      callback("INITIAL_SESSION", session);
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    },
    getSession: async () => ({ data: { session } }),
    getUser: async () => ({ data: { user: session.user } }),
  };
  return {
    crmBrowser: async () => ({ auth }),
    storedCrmSession: () => ({ token: session.access_token }),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const reloadBlocked = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

async function hideWithDraft() {
  stubDialog();
  const user = userEvent.setup();
  const staff = { id: "rep", auth_user_id: "user", display_name: "Rep", active: true };
  vi.mocked(getCurrentStaff).mockResolvedValue(staff);
  vi.mocked(getEvent).mockResolvedValue({
    id: router.query.id,
    revision: 1,
    stage: "new_inquiry",
    contacts: [{ id: "contact", person: { full_name: "Sample", phone_e164: "+919876543210" } }],
    owner_staff_id: staff.id,
    owner: { display_name: staff.display_name },
    follow_ups: [],
    functions: [{ id: "f", name: "Wedding", event_date: null }],
    previous_quotes: [],
    budget_paise: null,
    quotes: [],
    quote_needs_review: false,
    received_on: "2026-12-17",
    channel: "call",
    notes: null,
  } as unknown as EventRecord);
  render(
    <CrmApp>
      <EventPage />
    </CrmApp>,
  );
  const trigger = await screen.findByRole("button", { name: "Add quote" });
  expect(reloadBlocked()).toBe(false);
  await user.click(trigger);
  const editor = screen.getByRole<HTMLDialogElement>("dialog", { name: "Add quote" });
  await user.type(within(editor).getByLabelText("Amount (₹)"), "9");
  await user.type(within(editor).getByLabelText("Title"), "Lawn");
  expect(reloadBlocked()).toBe(true);

  act(() => window.dispatchEvent(new Event("pagehide")));
  expect(screen.getByRole("heading", { name: "Blue House CRM" })).toBeTruthy();
  expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  expect(editor.isConnected).toBe(false);
  expect(reloadBlocked()).toBe(true);
  expect(editor.open).toBe(false);
  return { trigger, editor };
}

it("restores the draft and handles browser Back in the editor", async () => {
  const { trigger, editor } = await hideWithDraft();
  const openEditor = vi.spyOn(editor, "showModal");
  vi.spyOn(history, "forward").mockImplementation(() => {});
  act(() => window.dispatchEvent(new Event("pageshow")));
  expect(await screen.findByRole("dialog", { name: "Add quote" })).toBe(editor);
  expect(openEditor).toHaveBeenCalledOnce();
  expect(editor.open).toBe(true);
  expect(document.activeElement).toBe(within(editor).getByLabelText("Title"));
  expect(within(editor).getByDisplayValue("Lawn")).toBeTruthy();
  expect(reloadBlocked()).toBe(true);

  act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
  });
  expect(history.forward).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog", { name: "Add quote" })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(reloadBlocked()).toBe(false);
});

it("protects the detached quote during a failed check until staff access is verified", async () => {
  const { editor } = await hideWithDraft();
  vi.mocked(getCurrentStaff).mockRejectedValueOnce(Error("offline"));
  act(() => window.dispatchEvent(new Event("pageshow")));
  await screen.findByText(/Couldn’t verify/);
  expect(screen.queryByDisplayValue("Lawn")).toBeNull();
  expect(reloadBlocked()).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("dialog", { name: "Add quote" })).toBe(editor);
  expect(within(editor).getByDisplayValue("Lawn")).toBeTruthy();
  await userEvent.click(within(editor).getByText("Cancel"));
  expect(reloadBlocked()).toBe(false);
});

it("keeps the editor closed when staff access is denied", async () => {
  const { editor } = await hideWithDraft();
  vi.mocked(getCurrentStaff).mockResolvedValueOnce(null);
  const openEditor = vi.spyOn(editor, "showModal");
  act(() => window.dispatchEvent(new Event("pageshow")));
  await screen.findByText(/isn’t approved/);
  expect(reloadBlocked()).toBe(false);
  expect(openEditor).not.toHaveBeenCalled();
  expect(screen.queryByDisplayValue("Lawn")).toBeNull();
});
