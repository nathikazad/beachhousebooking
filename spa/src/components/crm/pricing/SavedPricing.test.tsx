// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SupabaseClient } from "@supabase/supabase-js";
import { stubDialog } from "../ui/stubDialog";
import { getEvent, type EventRecord } from "../../../utils/lib/crm/reads";
import { SavedPricing } from "./SavedPricing";

vi.mock("../../../utils/lib/crm/reads", () => ({ getEvent: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const event = {
  id: "sample",
  revision: 1,
  budget_paise: 0,
  estimate_paise: null,
  next_promise: "Discuss menu",
  notes: "Outside catering",
};

async function open() {
  stubDialog();
  const user = userEvent.setup();
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const getSession = vi.fn(async () => ({
    data: { session: { user: { id: "rep" }, access_token: "fixture" } },
  }));
  const props = {
    event,
    client: { auth: { getSession } } as unknown as SupabaseClient,
    onChanged: vi.fn(),
    recheck: vi.fn(),
    subject: "rep",
  };
  const view = render(<SavedPricing {...props} />);
  const edit = screen.getByRole("button", { name: "Edit budget and quote" });
  await user.click(edit);
  const sheet = within(screen.getByRole("dialog"));
  const amount = sheet.getByLabelText("Quoted amount (₹)") as HTMLInputElement;
  const done = sheet.getByText("Done") as HTMLButtonElement;
  return { user, request, props, view, edit, sheet, amount, done, getSession };
}

it("validates both inputs and cancels without changing the record", async () => {
  const { user, request, edit, sheet, amount, done } = await open();
  expect(screen.getByText("₹0")).toBeTruthy();
  expect(screen.getByText("Not quoted yet")).toBeTruthy();
  await user.type(amount, "-2");
  await user.type(sheet.getByLabelText("Customer budget (₹)"), ".000");
  expect(done.disabled).toBe(true);
  expect(sheet.getAllByText(/Enter ₹0/)).toHaveLength(2);
  await user.click(sheet.getByText("Cancel"));
  expect(request).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(edit);
  await user.click(edit);
  expect((screen.getByLabelText("Quoted amount (₹)") as HTMLInputElement).value).toBe("");
});

it("preserves the draft on failure and guards the pending save", async () => {
  const { user, request, props, sheet, amount, done } = await open();
  await user.type(amount, "₹3,25,000.05");
  await user.clear(sheet.getByLabelText("Next step"));
  request.mockRejectedValueOnce(new Error("offline"));
  await user.click(done);
  expect(await sheet.findByRole("alert")).toBeTruthy();
  expect(amount.value).toBe("₹3,25,000.05");
  expect(props.onChanged).not.toHaveBeenCalled();
  let finish!: (r: Response) => void;
  request.mockReturnValueOnce(
    new Promise<Response>((resolve) => {
      finish = resolve;
    }),
  );
  await user.dblClick(done);
  expect(done.disabled).toBe(true);
  fireEvent(screen.getByRole("dialog"), new Event("cancel"));
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    eventId: "sample",
    revision: 1,
    estimate_paise: 32500005,
    budget_paise: 0,
    next_promise: null,
    notes: event.notes,
  });
  finish(Response.json({ revision: 2 }));
  await vi.waitFor(() => expect(props.onChanged).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("pins the opening revision across refresh and requires explicit conflict resolution", async () => {
  const { user, request, props, view, sheet, amount, done } = await open();
  await user.type(amount, "100");
  const latest = { ...event, revision: 2, estimate_paise: 20000 };
  view.rerender(<SavedPricing {...props} event={latest} />);
  vi.mocked(getEvent).mockResolvedValueOnce(latest as EventRecord);
  request.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  await user.click(done);
  expect(await sheet.findByText("₹200")).toBeTruthy();
  expect(amount.value).toBe("100");
  expect(JSON.parse(request.mock.calls[0][1].body).revision).toBe(1);
  request.mockResolvedValueOnce(Response.json({ revision: 3 }));
  await user.click(sheet.getByText("Replace with my edits"));
  expect(JSON.parse(request.mock.calls[1][1].body).revision).toBe(2);
  expect(props.onChanged).toHaveBeenCalledTimes(1);
});

it("recognizes an already committed save on retry", async () => {
  const { user, request, props, amount, done } = await open();
  await user.type(amount, "0");
  vi.mocked(getEvent).mockResolvedValueOnce({ ...event, revision: 2, estimate_paise: 0 } as EventRecord);
  request.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  await user.click(done);
  expect(props.onChanged).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledTimes(1);
});

it("does not submit a previous rep’s draft under a new login", async () => {
  const { user, request, props, getSession, amount, done } = await open();
  await user.type(amount, "12");
  getSession.mockResolvedValueOnce({ data: { session: { user: { id: "other" }, access_token: "fixture" } } });
  await user.click(done);
  expect(props.recheck).toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(amount.value).toBe("12");
});
