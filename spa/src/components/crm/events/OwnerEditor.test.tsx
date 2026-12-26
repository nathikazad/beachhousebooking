// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getEvent, listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { useCrmSession } from "../session";
import { CrmRoot } from "../ui";
import { stubDialog } from "../ui/stubDialog";
import { OwnerEditor } from "./OwnerEditor";

vi.mock("../session", () => ({ useCrmSession: vi.fn() }));
vi.mock("../../../utils/lib/crm/reads", () => ({ getEvent: vi.fn(), listActiveStaff: vi.fn() }));

const staff = { id: "original", display_name: "Alex", auth_user_id: "user", active: true };
const target = { ...staff, id: "selected", display_name: "Riya" };
const other = { ...staff, id: "namesake" };
const event: EventRecord = {
  booking_stage: null, fully_confirmed: false, booking_review: false,
  held_count: 0, confirmed_count: 0, legacy_review: false, manual_stage_unknown: false,
  id: "event",
  owner_staff_id: staff.id,
  owner: staff,
  revision: 1,
  stage: "new_inquiry",
  contacts: [],
  functions: [],
  follow_ups: [],
  quotes: [],
  previous_quotes: [],
  quote_needs_review: false,
  created_by: staff.id,
  created_at: "2026-12-17T00:00:00Z",
  updated_by: staff.id,
  updated_at: "2026-12-17T00:00:00Z",
  received_on: "2026-12-17",
  channel: "call",
  referral_source: null,
  form_number: null,
  bride_name: null,
  request_id: "request",
  request_hash: "hash",
  current_quote_version_id: null,
  estimate_paise: null,
  notes: null,
  budget_paise: null,
};
const recheck = vi.fn();
const post = vi.fn();
const onChanged = vi.fn();
const view = (record = event) => (
  <CrmRoot>
    <OwnerEditor event={record} onDismiss={vi.fn()} onChanged={onChanged} />
  </CrmRoot>
);
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save owner" }));
async function choose() {
  const editor = render(view());
  const select = await screen.findByLabelText<HTMLSelectElement>("Event owner");
  fireEvent.change(select, { target: { value: target.id } });
  return { editor, select };
}

beforeEach(() => {
  stubDialog();
  vi.stubGlobal("fetch", post);
  const session = { user: { id: staff.auth_user_id }, access_token: "fixture" };
  vi.mocked(useCrmSession).mockReturnValue({
    client: { auth: { getSession: async () => ({ data: { session } }) } } as ReturnType<
      typeof useCrmSession
    >["client"],
    staff,
    recheck,
    listVersion: 0,
    signOut: vi.fn(),
  });
  vi.mocked(listActiveStaff).mockResolvedValue([staff, target, other]);
  vi.mocked(getEvent).mockResolvedValue({ ...event, revision: 3 });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the opening owner and revision through a delayed parent refresh until explicit review", async () => {
  post
    .mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ revision: 4 }));
  const { editor, select } = await choose();
  screen.getByText(/Scheduled visits move.*reminders stay/);
  editor.rerender(view({ ...event, revision: 2, owner_staff_id: target.id, owner: target }));
  save();
  const current = await screen.findByText("Current event owner · Alex · original");
  expect(document.activeElement).toBe(current.parentElement);
  expect(post.mock.calls[0][0]).toBe("/api/crm/owner");
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({ revision: 1, owner_staff_id: target.id });
  fireEvent.click(screen.getByText("Review my edits"));
  editor.rerender(view({ ...event, revision: 5 }));
  expect(select.value).toBe(target.id);
  save();
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith(true));
  expect(JSON.parse(post.mock.calls[1][1].body)).toMatchObject({ revision: 3, owner_staff_id: target.id });
});

it("waits for staff verification, shows the current owner and lets the rep retry the retained choice", async () => {
  let verify!: (valid: boolean) => void;
  recheck.mockReturnValueOnce(new Promise<boolean>((resolve) => (verify = resolve)));
  post
    .mockResolvedValueOnce(Response.json({ kind: "denied" }, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ revision: 4 }));
  const { select } = await choose();
  save();
  await waitFor(() => expect(recheck).toHaveBeenCalledOnce());
  expect(getEvent).not.toHaveBeenCalled();
  await act(async () => verify(true));
  await screen.findByText("Current event owner · Alex · original");
  expect(select.value).toBe(target.id);
  expect(post).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("Review my edits"));
  save();
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith(true));
  expect(JSON.parse(post.mock.calls[1][1].body)).toMatchObject({ revision: 3, owner_staff_id: target.id });
});

it("requires an active replacement when the chosen owner has left the team", async () => {
  post.mockResolvedValueOnce(Response.json({ kind: "invalid" }, { status: 400 }));
  const { select } = await choose();
  vi.mocked(listActiveStaff).mockResolvedValue([staff, other]);
  save();
  fireEvent.click(await screen.findByText("Review my edits"));
  expect(select.selectedOptions[0].textContent).toBe("Unavailable rep");
  save();
  expect(post).toHaveBeenCalledOnce();
  fireEvent.change(select, { target: { value: other.id } });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save owner" }).disabled).toBe(false);
});

it("does not reapply an owner change to a closed event", async () => {
  vi.mocked(getEvent).mockResolvedValue({ ...event, stage: "lost", revision: 2 });
  post.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  await choose();
  save();
  await screen.findByText("This event is closed.");
  expect(screen.queryByText("Review my edits")).toBeNull();
  expect(screen.queryByText("Save owner")).toBeNull();
  expect(post).toHaveBeenCalledOnce();
});

it("keeps a denied choice locked when verification fails and lets the same staff member check again", async () => {
  recheck.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  post.mockResolvedValueOnce(Response.json({ kind: "denied" }, { status: 403 }));
  const { select } = await choose();
  save();
  const check = await screen.findByText("Check staff access again");
  expect(getEvent).not.toHaveBeenCalled();
  expect(select.disabled).toBe(true);
  expect(select.value).toBe(target.id);
  fireEvent.click(check);
  fireEvent.click(await screen.findByText("Review my edits"));
  expect(select.disabled).toBe(false);
  expect(select.value).toBe(target.id);
  expect(post).toHaveBeenCalledOnce();
});
