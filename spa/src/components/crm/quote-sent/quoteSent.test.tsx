// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MarkQuoteSent, dismissSentQuote } from ".";
import { stubDialog } from "../ui/stubDialog";

const { session } = vi.hoisted(() => ({
  session: {
    staff: { id: "rep", auth_user_id: "user" },
    recheck: vi.fn(),
    client: {
      auth: {
        getSession: async () => ({ data: { session: { user: { id: "user" }, access_token: "fixture" } } }),
      },
    },
  },
}));
vi.mock("../session", () => ({ useCrmSession: () => session }));
const fetchQuote = vi.fn();
const changed = vi.fn();
const versionId = crypto.randomUUID();
const event = {
  quotes: [{ id: versionId, title: "Wedding", amount_paise: 32500001 }],
  id: crypto.randomUUID(),
  stage: "quote_sent",
  revision: 7,
  owner: { display_name: "Yasmin" },
  follow_ups: [
    { task:"Send quote", due_at: "2026-12-15T11:30:00Z", completed_at: "2026-12-16T11:30:00Z" },
    { task:"Call", due_at: "2026-12-17T18:35:00Z", completed_at: null },
  ],
} as unknown as React.ComponentProps<typeof MarkQuoteSent>["event"];
const preview = {
  kind: "preview",
  amount: "₹3,25,000.01",
  fingerprint: "a".repeat(64),
  terms: [
    { label: "Includes", value: "Wedding" },
    { label: "Tax", value: "18% GST extra" },
  ],
};
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const body = (index: number) => JSON.parse(fetchQuote.mock.calls[index][1].body);
beforeEach(() => {
  stubDialog();
  vi.stubGlobal("fetch", fetchQuote);
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  session.staff.id = "rep";
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

async function review() {
  fetchQuote.mockResolvedValueOnce(Response.json(preview));
  const view = render(<MarkQuoteSent event={event} onChanged={changed} />);
  await click("Record shared price");
  await screen.findByText(preview.amount);
  return view;
}
it("previews the inclusions, tax, owner and first open reminder in India time before any write", async () => {
  await review();
  expect(screen.getByText("Wedding")).toBeTruthy();
  expect(screen.getByText("18% GST extra")).toBeTruthy();
  expect(screen.getByText("Yasmin")).toBeTruthy();
  expect(screen.getByText(/Call · 18 Dec 2026.*12:05/i)).toBeTruthy();
  await click("Cancel");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetchQuote).toHaveBeenCalledTimes(1);
  expect(body(0)).toEqual({ mode: "preview", versionId, eventId: event.id, revision: 7 });
  expect(changed).not.toHaveBeenCalled();
});
it("retries the same request after uncertainty and only refreshes on confirmation", async () => {
  await review();
  fetchQuote
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ kind: "saved", id: "receipt", replayed: true }));
  await click("Mark as sent");
  await screen.findByRole("alert");
  expect(changed).not.toHaveBeenCalled();
  await click("Retry save");
  expect(body(1)).toEqual({
    mode: "confirm",
    versionId,
    eventId: event.id,
    revision: 7,
    fingerprint: preview.fingerprint,
    request_id: expect.any(String),
  });
  expect(body(2)).toEqual(body(1));
  expect(fetchQuote.mock.calls.map(([url]) => url)).toEqual(Array(3).fill("/api/crm/quote-sent"));
  expect(changed).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("requires a new review before editing or confirming a refreshed event", async () => {
  const edit = vi.fn();
  const view = await review();
  view.rerender(<MarkQuoteSent event={{ ...event, revision: 8 }} onChanged={changed} onEdit={edit} />);
  expect(screen.queryByRole("button", { name: "Edit quote" })).toBeNull();
  expect(screen.queryByText("Mark as sent")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("This event changed");
  await click("Refresh event");
  expect(changed).toHaveBeenCalledWith(false, expect.any(HTMLButtonElement));
  expect(edit).not.toHaveBeenCalled();
  expect(fetchQuote).toHaveBeenCalledOnce();
});
it("pins the preview revision and requires a new review on server conflict", async () => {
  await review();
  fetchQuote.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  await click("Mark as sent");
  expect(body(1).revision).toBe(7);
  expect(screen.queryByText("Mark as sent")).toBeNull();
  await click("Refresh event");
  expect(changed).toHaveBeenCalledOnce();
});
it("blocks repeated taps while recording the quote", async () => {
  await review();
  const save = Promise.withResolvers<Response>();
  fetchQuote.mockReturnValueOnce(save.promise);
  await userEvent.dblClick(screen.getByRole("button", { name: "Mark as sent" }));
  expect(fetchQuote).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true);
  save.resolve(Response.json({ kind: "saved", id: "receipt" }));
  await screen.findByText(/Quote recorded in Progress updates/);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("checks a dismissed uncertain save before offering a revised quote and never resends a receipt", async () => {
  const view = await review();
  fetchQuote
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(Response.json({ kind: "saved", id: "receipt", replayed: true }))
    .mockResolvedValueOnce(Response.json(preview));
  await click("Mark as sent");
  await screen.findByRole("alert");
  await click("Close review");
  expect(changed).toHaveBeenCalledWith(false, expect.any(HTMLButtonElement));
  const revised = { ...event, revision: 8, stage: "quote_sent" };
  view.rerender(<MarkQuoteSent event={revised} onChanged={changed} />);
  expect(screen.getByText(/may already be recorded/)).toBeTruthy();
  await click("Check quote save");
  expect(body(2)).toEqual({ mode: "preview", versionId, eventId: event.id, revision: 8, retry_id: body(1).request_id });
  await screen.findByText(/Quote recorded in Progress updates/);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(changed).toHaveBeenLastCalledWith(true, expect.any(HTMLButtonElement));
  expect(sessionStorage.length).toBe(0);
  await click("Record shared price");
  expect(body(3)).toEqual({ mode: "preview", versionId, eventId: event.id, revision: 8 });
  expect(fetchQuote).toHaveBeenCalledTimes(4);
});

it("retains only the staff and event scoped IDs through reload, Back and a late confirmation", async () => {
  const view = await review();
  const original = Promise.withResolvers<Response>();
  fetchQuote
    .mockReturnValueOnce(original.promise)
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({ kind: "saved", id: "receipt", replayed: true }));
  await click("Mark as sent");
  const id = body(1).request_id;
  expect(id).toMatch(/^[a-f\d-]{36}$/);
  expect(Object.values(sessionStorage)).toEqual([versionId + ":" + id]);
  view.unmount();

  session.staff.id = "other";
  const restored = render(<MarkQuoteSent event={event} onChanged={changed} />);
  expect(screen.getByRole("button", { name: "Record shared price" })).toBeTruthy();
  session.staff.id = "rep";
  restored.rerender(<MarkQuoteSent event={{ ...event, id: crypto.randomUUID() }} onChanged={changed} />);
  expect(screen.getByRole("button", { name: "Record shared price" })).toBeTruthy();
  restored.rerender(<MarkQuoteSent event={event} onChanged={changed} />);
  await click("Check quote save");
  expect(body(2).retry_id).toBe(id);
  await screen.findByText(preview.amount);
  act(() => {
    expect(dismissSentQuote()).toBe(true);
  });
  await click("Check quote save");
  expect(body(3).retry_id).toBe(id);
  await act(async () => original.resolve(Response.json({ kind: "saved", id: "receipt" })));
  expect(changed).toHaveBeenCalledTimes(1);
  expect(Object.values(sessionStorage)).toEqual([versionId + ":" + id]);
  await click("Retry save");
  expect(body(4)).toEqual(body(1));
  expect(sessionStorage.length).toBe(0);
});

it("treats a rejected confirmation as definitive", async () => {
  await review();
  fetchQuote.mockResolvedValueOnce(new Response(null, { status: 400 }));
  await click("Mark as sent");
  expect((await screen.findByRole("alert")).textContent).toContain("Request rejected");
  expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
  expect(sessionStorage.length).toBe(0);
  expect(changed).not.toHaveBeenCalled();
});
it("distinguishes missing, failed and zero offers, and rechecks denied access", async () => {
  fetchQuote
    .mockResolvedValueOnce(Response.json({ kind: "missing" }))
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(Response.json({ ...preview, amount: "₹0", terms: [] }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  render(<MarkQuoteSent event={{ ...event, stage: "quote_sent" }} onChanged={changed} />);
  await click("Record shared price");
  await screen.findByText(/This event changed/);
  expect(screen.queryByText("Mark as sent")).toBeNull();
  await click("Refresh event");
  changed.mockClear();
  await click("Record shared price");
  await click("Try again");
  await screen.findByText("₹0");
  await click("Mark as sent");
  await waitFor(() => expect(session.recheck).toHaveBeenCalledOnce());
  expect(changed).not.toHaveBeenCalled();
});
it.each(["lost", "confirmed", "new_inquiry", "pre_confirmed"])("has no action for %s", (stage) => {
  render(<MarkQuoteSent event={{ ...event, stage }} onChanged={changed} />);
  expect(screen.queryByRole("button")).toBeNull();
});

it("Back closes the preview and ignores its late response after reopening", async () => {
  let release!: (response: Response) => void;
  fetchQuote
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
    )
    .mockResolvedValueOnce(Response.json({ ...preview, amount: "₹1" }));
  render(<MarkQuoteSent event={event} onChanged={changed} />);
  await click("Record shared price");
  act(() => {
    expect(dismissSentQuote()).toBe(true);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  await click("Record shared price");
  await screen.findByText("₹1");
  await act(async () => {
    release(Response.json(preview));
  });
  expect(screen.queryByText(preview.amount)).toBeNull();
  expect(screen.getByText("₹1")).toBeTruthy();
  expect(changed).not.toHaveBeenCalled();
});

it("requires an explicit offer for matching prices and pins that version through confirmation", async () => {
  const middle = { ...event.quotes[0], id: crypto.randomUUID(), title: "DJ only", notes: "No villa" };
  const quotes = [event.quotes[0], middle, { ...middle, title: "Villa", id: crypto.randomUUID() }];
  render(<MarkQuoteSent event={{ ...event, quotes }} onChanged={changed} />);
  await click("Record shared price");
  expect(fetchQuote).not.toHaveBeenCalled();
  expect(screen.queryByText("Mark as sent")).toBeNull();
  fetchQuote.mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({ kind: "saved", id: "receipt" }));
  await userEvent.click(screen.getByRole("button", { name: /DJ only.*No villa/ }));
  await click("Mark as sent");
  expect([body(0).versionId, body(1).versionId]).toEqual([middle.id, middle.id]);
});

it("hides the action until a quote exists", () => {
  render(<MarkQuoteSent event={{ ...event, quotes: [] }} onChanged={changed} />);
  expect(screen.queryByRole("button")).toBeNull();
});

it.each([true, false])("checks a pre-upgrade request without inferring an offer (saved %s)", async (saved) => {
  const id = crypto.randomUUID();
  sessionStorage.setItem("crm-quote-sent:rep:" + event.id, id);
  fetchQuote.mockResolvedValueOnce(Response.json(saved
    ? { kind: "saved", id: "receipt", replayed: true }
    : { kind: "missing" }));
  render(<MarkQuoteSent event={event} onChanged={changed} />);
  await click("Check quote save");
  expect(body(0)).toEqual({ mode: "preview", eventId: event.id, revision: 7, retry_id: id });
  await screen.findByText(saved ? /Quote recorded in Progress/ : /Which quote did you share/);
  expect(fetchQuote).toHaveBeenCalledOnce();
  expect(sessionStorage.length).toBe(0);
});

it("permits switching offers only after checking a failed share with no receipt", async () => {
  const second = { ...event.quotes[0], id: crypto.randomUUID(), title: "Other" };
  const quotes = [...event.quotes, second];
  render(<MarkQuoteSent event={{ ...event, quotes }} onChanged={changed} />);
  fetchQuote.mockResolvedValueOnce(Response.json(preview))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({ kind: "saved", id: "new" }));
  await click("Record shared price");
  await userEvent.click(screen.getByText("Wedding"));
  await click("Mark as sent");
  expect(screen.queryByText("Choose another quote")).toBeNull();
  await click("Close review");
  await click("Check quote save");
  await click("Choose another quote");
  await userEvent.click(screen.getByText("Other"));
  await click("Mark as sent");
  expect(body(2).retry_id).toBe(body(1).request_id);
  expect(body(4).request_id).not.toBe(body(1).request_id);
  expect(body(4).versionId).toBe(second.id);
});
