// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { QuoteVersion } from "../../../utils/lib/crm/quoteHistory";
import { getEvent, type EventRecord } from "../../../utils/lib/crm/reads";
import { stubDialog } from "../ui/stubDialog";
import { QuoteDetails } from "./QuoteDetails";

const { recheck, lookup } = vi.hoisted(() => ({ recheck: vi.fn(), lookup: vi.fn() }));
vi.mock("../session", () => ({
  useCrmSession: () => ({
    staff: { auth_user_id: "rep" }, recheck,
    client: { auth: {
      getSession: lookup,
    } },
  }),
}));
vi.mock("../../../utils/lib/crm/reads", () => ({ getEvent: vi.fn() }));
const post = vi.fn();
const props = {
  event: { id: "event", revision: 2 },
  onSaved: vi.fn(), onDismiss: vi.fn(), onPending: vi.fn(),
};
const body = (index: number) => JSON.parse(post.mock.calls[index][1].body);
const button = (name: string) => screen.getByRole("button", { name });
const field = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
beforeEach(() => {
  stubDialog();
  lookup.mockResolvedValue({ data: { session: { user: { id: "rep" }, access_token: "test" } } });
  vi.stubGlobal("fetch", post);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("requires a title and a valid INR amount, accepts zero and trims optional notes", async () => {
  render(<QuoteDetails {...props} />);
  const save = button("Save quote");
  field("Title", " ");
  field("Amount (₹)", "0");
  expect(save).toHaveProperty("disabled", true);
  field("Title", "  Sample  ");
  field("Amount (₹)", "1,234,500.01");
  expect(save).toHaveProperty("disabled", true);
  field("Amount (₹)", "0");
  field("Notes · Optional", "  No DJ  ");
  post.mockResolvedValueOnce(Response.json({ revision: 3, versionId: "new" }));
  await userEvent.click(save);
  expect(post.mock.calls[0][0]).toBe("/api/crm/events/quotes");
  expect(body(0)).toEqual({
    eventId: "event", revision: 2, request_id: expect.any(String), previous_version_id: null,
    title: "Sample", amount_paise: 0, notes: "No DJ",
  });
  expect(props.onSaved).toHaveBeenCalledWith("new", 3);
});

it("prevents repeated taps and pins an uncertain save to its original request and revision", async () => {
  const view = render(<QuoteDetails {...props} />);
  const first = Promise.withResolvers<Response>();
  post.mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(Response.json({ revision: 3, versionId: "new", replayed: true }));
  field("Title", "Lawn");
  field("Amount (₹)", "₹3,50,000.05");
  await userEvent.dblClick(button("Save quote"));
  expect(post).toHaveBeenCalledOnce();
  expect(button("Cancel")).toHaveProperty("disabled", true);
  first.reject(Error("offline"));
  await screen.findByText(/Couldn’t confirm/);
  view.rerender(<QuoteDetails {...props} event={{ ...props.event, revision: 5 }} />);
  expect(screen.getByDisplayValue("Lawn")).toHaveProperty("disabled", true);
  await userEvent.click(button("Try again"));
  expect(body(1)).toEqual(body(0));
  expect(body(1)).toMatchObject({ amount_paise: 35000005, notes: null, revision: 2 });
  expect(props.onSaved).toHaveBeenCalledOnce();
});

it("preserves an edit across a conflict and shows the corrected offer before a new save", async () => {
  const original = { id: "middle", title: "Lawn", notes: null, amount_paise: 30000000 } as QuoteVersion;
  const revised = { ...original, id: "edited", previous_version_id: original.id, title: "Lawn with DJ" };
  vi.mocked(getEvent).mockResolvedValueOnce({
    revision: 6, previous_quotes: [original], quotes: [{ ...original, id: "another" }, revised],
  } as EventRecord);
  post.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ revision: 7, versionId: "last" }));
  render(<QuoteDetails {...props} quote={original} />);
  expect(button("Save changes")).toHaveProperty("disabled", true);
  field("Notes · Optional", "No villa");
  await userEvent.click(button("Save changes"));
  expect(body(0)).toMatchObject({ previous_version_id: "middle", revision: 2 });
  await userEvent.click(button("Review saved quotes"));
  await screen.findByText("Lawn with DJ");
  expect(screen.getByDisplayValue("No villa")).toBeTruthy();
  expect(post).toHaveBeenCalledOnce();
  field("Title", "Lawn with DJ");
  await userEvent.click(button("Save changes"));
  expect(body(1)).toMatchObject({ previous_version_id: "edited", revision: 6, notes: "No villa" });
  expect(body(1).request_id).not.toBe(body(0).request_id);
});

it.each([403, 413, 500])("retains the draft for a %i and refreshes on Cancel only if unconfirmed", async (status) => {
  post.mockResolvedValueOnce(new Response(null, { status }));
  render(<QuoteDetails {...props} />);
  field("Title", "Lawn");
  field("Amount (₹)", "500");
  await userEvent.click(button("Save quote"));
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  expect(recheck).toHaveBeenCalledTimes(status === 403 ? 1 : 0);
  expect(screen.getByDisplayValue("Lawn")).toBeTruthy();
  await userEvent.click(button("Cancel"));
  expect(props.onDismiss).toHaveBeenCalledWith(status === 500);
  expect(props.onSaved).not.toHaveBeenCalled();
});

it("unlocks the draft when session refresh hangs and ignores its late response", async () => {
  vi.useFakeTimers();
  const session = Promise.withResolvers<unknown>();
  lookup.mockReturnValueOnce(session.promise);
  render(<QuoteDetails {...props} />);
  field("Title", "Lawn");
  field("Amount (₹)", "500");
  fireEvent.click(button("Save quote"));
  await act(() => vi.advanceTimersByTimeAsync(30001));
  expect(button("Cancel")).toHaveProperty("disabled", false);
  expect(screen.getByDisplayValue("Lawn")).toHaveProperty("disabled", false);
  await act(async () => session.resolve({ data: { session: { user: { id: "rep" } } } }));
  expect(post).not.toHaveBeenCalled();
});

it("rechecks staff access if a conflict review is denied", async () => {
  post.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  vi.mocked(getEvent).mockRejectedValueOnce({ code: "42501" });
  render(<QuoteDetails {...props} />);
  field("Title", "Lawn");
  field("Amount (₹)", "500");
  await userEvent.click(button("Save quote"));
  await userEvent.click(button("Review saved quotes"));
  expect(recheck).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledOnce();
});
