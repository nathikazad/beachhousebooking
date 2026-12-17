// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SupabaseClient } from "@supabase/supabase-js";
import { stubDialog } from "../ui/stubDialog";
import { getEvent, type EventRecord } from "../../../utils/lib/crm/reads";
import { plainQuote } from "../../../utils/lib/crm/quotes";
import { pricingDraft } from "../../../utils/lib/crm/pricing";
import { PricingFields, PricingSummary } from "./PricingFields";
import { SavedPricing } from "./SavedPricing";

vi.mock("../../../utils/lib/crm/reads", () => ({ getEvent: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const event = {
  id: "sample",
  revision: 1,
  budget_paise: 0,
  next_promise: "Discuss menu",
  notes: "Outside catering",
};

function open(paise?: number, needsReview = false) {
  stubDialog();
  const user = userEvent.setup();
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  const getSession = vi.fn(async () => ({
    data: { session: { user: { id: "rep" }, access_token: "fixture" } },
  }));
  const props = {
    event: {
      ...event,
      quote: paise === undefined ? undefined : plainQuote(paise),
      quote_needs_review: needsReview,
    },
    client: { auth: { getSession } } as unknown as SupabaseClient,
    onChanged: vi.fn(),
    onDismiss: vi.fn(),
    onPending: vi.fn(),
    onDirty: vi.fn(),
    recheck: vi.fn(),
    subject: "rep",
  };
  const view = render(<SavedPricing {...props} />);
  const sheet = within(screen.getByRole("dialog"));
  const amount = sheet.queryByLabelText("Quoted amount (₹)") as HTMLInputElement;
  const budget = sheet.getByLabelText("Customer budget (₹)") as HTMLInputElement;
  const promise = sheet.getByLabelText("Next step") as HTMLInputElement;
  const done = sheet.getByText("Done") as HTMLButtonElement;
  return {
    user,
    request,
    props,
    view,
    sheet,
    amount,
    budget,
    promise,
    done,
    getSession,
  };
}

const editor = () => within(screen.getByRole("dialog", { name: "Quote details" }));

function enter(amount: HTMLInputElement, value: string) {
  fireEvent.change(amount, { target: { value } });
  fireEvent.click(editor().getByText("Save"));
}

function stale() {
  return Response.json({ kind: "stale" }, { status: 409 });
}

function pendingResponse() {
  let finish!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  return { response, finish };
}

it("keeps notes in the shared intake fields and summary by default", () => {
  const change = vi.fn();
  const view = render(<PricingSummary value={event} />);
  expect(screen.getByText("₹0")).toBeTruthy();
  expect(screen.getByText("Not quoted yet")).toBeTruthy();
  expect(screen.getByText(event.notes)).toBeTruthy();
  view.rerender(<PricingFields value={pricingDraft(event)} onChange={change} guardTap={vi.fn()} />);
  expect(screen.getByDisplayValue(event.notes)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Event notes/), {
    target: { value: "Updated notes" },
  });
  expect(change).toHaveBeenCalledWith({
    ...pricingDraft(event),
    notes: "Updated notes",
  });
});

it("describes the automatic quote editor before the first key", () => {
  const { amount } = open();
  const hint = amount.getAttribute("aria-describedby");
  expect(hint && document.getElementById(hint)?.textContent).toMatch(/opens the quote details/i);
});

it("validates both inputs and cancels without changing the record", async () => {
  const { user, request, props, view, sheet, amount, budget, done } = open();
  expect(budget.value).toBe("0");
  expect(amount.value).toBe("");
  expect(sheet.queryByLabelText(/Event notes/)).toBeNull();
  await user.type(budget, ".000");
  fireEvent.change(amount, { target: { value: "-2" } });
  expect(done.disabled).toBe(true);
  expect(sheet.getAllByText(/Enter ₹0/)).toHaveLength(2);
  await user.click(editor().getByText("Cancel"));
  await user.click(sheet.getByText("Cancel"));
  expect(request).not.toHaveBeenCalled();
  expect(props.onDismiss).toHaveBeenCalledOnce();
  expect(props.onChanged).not.toHaveBeenCalled();
  view.unmount();
  render(<SavedPricing {...props} />);
  expect((screen.getByLabelText("Quoted amount (₹)") as HTMLInputElement).value).toBe("");
});

it("preserves the draft on failure and guards the pending save", async () => {
  const { user, request, props, sheet, amount, promise, done } = open();
  enter(amount, "₹3,25,000.05");
  await user.clear(promise);
  request.mockRejectedValueOnce(new Error("offline"));
  await user.click(done);
  expect(await sheet.findByRole("alert")).toBeTruthy();
  expect(sheet.getByRole("button", { name: /₹3,25,000.05/ })).toBeTruthy();
  expect(props.onChanged).not.toHaveBeenCalled();
  const { response, finish } = pendingResponse();
  request.mockReturnValueOnce(response);
  await user.dblClick(done);
  expect(done.disabled).toBe(true);
  expect(props.onPending.mock.calls).toEqual([[true], [false], [true]]);
  fireEvent(screen.getByRole("dialog"), new Event("cancel"));
  expect(props.onDismiss).not.toHaveBeenCalled();
  expect(props.onChanged).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    eventId: "sample",
    revision: 1,
    quote: plainQuote(32500005),
    budget_paise: 0,
    next_promise: null,
  });
  await act(async () => finish(Response.json({ revision: 2 })));
  expect(props.onChanged).toHaveBeenCalledOnce();
  expect(props.onPending).toHaveBeenLastCalledWith(false);
});

it("pins the opening revision and prevents a quick double tap from replacing a newer quote", async () => {
  const { user, request, props, view, sheet, amount, done } = open();
  enter(amount, "100");
  const latest = {
    ...event,
    revision: 2,
    quote: plainQuote(20000),
    notes: "New notes",
  };
  view.rerender(<SavedPricing {...props} event={latest} />);
  vi.mocked(getEvent).mockResolvedValueOnce(latest as EventRecord);
  request.mockResolvedValueOnce(stale());
  await user.dblClick(done);
  expect(await sheet.findByText("₹200 · GST unknown")).toBeTruthy();
  expect(sheet.queryByText(latest.notes)).toBeNull();
  expect(sheet.getByRole("button", { name: /₹100/ })).toBeTruthy();
  expect(JSON.parse(request.mock.calls[0][1].body).revision).toBe(1);
  const replace = sheet.getByText("Replace with my edits") as HTMLButtonElement;
  expect(replace.disabled).toBe(true);
  await user.click(replace);
  expect(request).toHaveBeenCalledOnce();
  request.mockResolvedValueOnce(Response.json({ revision: 3 }));
  await user.click(sheet.getByRole("checkbox", { name: /reviewed/ }));
  await user.click(replace);
  expect(JSON.parse(request.mock.calls[1][1].body).revision).toBe(2);
  expect(props.onChanged).toHaveBeenCalledOnce();
});

it("updates untouched fields and keeps edits across conflicts, requiring review each time", async () => {
  const { user, request, props, sheet, amount, budget, promise, done } = open();
  await user.type(budget, ".00");
  await user.type(promise, "  ");
  enter(amount, "100.00");
  const latest = {
    ...event,
    revision: 2,
    budget_paise: 5000,
    quote: plainQuote(10000),
    next_promise: "Call",
  };
  vi.mocked(getEvent)
    .mockResolvedValueOnce(latest as EventRecord)
    .mockResolvedValueOnce({
      ...latest,
      revision: 3,
      budget_paise: null,
      quote: plainQuote(40000),
      next_promise: "Send menu",
    } as EventRecord);
  request.mockResolvedValueOnce(stale()).mockResolvedValueOnce(stale());
  await user.click(done);
  expect(budget.value).toBe("50");
  expect(promise.value).toBe("Call");
  expect(sheet.getByRole("button", { name: /₹100/ })).toBeTruthy();
  await user.click(sheet.getByRole("checkbox"));
  await user.click(sheet.getByText("Replace with my edits"));
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    eventId: event.id,
    revision: 2,
    budget_paise: 5000,
    quote: plainQuote(10000),
    next_promise: "Call",
  });
  expect(await sheet.findByText("₹400 · GST unknown")).toBeTruthy();
  expect(budget.value).toBe("");
  expect(promise.value).toBe("Send menu");
  expect(sheet.getByRole("button", { name: /₹100/ })).toBeTruthy();
  expect((sheet.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  expect((sheet.getByText("Replace with my edits") as HTMLButtonElement).disabled).toBe(true);
  await user.click(sheet.getByText("Cancel"));
  expect(props.onChanged).toHaveBeenCalledOnce();
  expect(props.onDismiss).not.toHaveBeenCalled();
});

it("recognizes an already committed save on retry even if notes changed", async () => {
  const { user, request, props, amount, done } = open();
  enter(amount, "0");
  vi.mocked(getEvent).mockResolvedValueOnce({
    ...event,
    revision: 2,
    quote: plainQuote(0),
    notes: "Other notes",
  } as EventRecord);
  request.mockResolvedValueOnce(stale());
  await user.click(done);
  expect(props.onChanged).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
});

it("explains a non-JSON 413 and keeps the promise editable without requiring a refresh", async () => {
  const { user, request, props, sheet, promise, done } = open();
  await user.type(promise, " tomorrow");
  request.mockResolvedValueOnce(new Response("Payload Too Large", { status: 413 }));
  await user.click(done);
  expect(sheet.getByRole("alert").textContent).toMatch(/shorten your promise/i);
  expect(promise.value).toBe("Discuss menu tomorrow");
  expect(promise.disabled).toBe(false);
  await user.click(sheet.getByText("Cancel"));
  expect(props.onDismiss).toHaveBeenCalledOnce();
  expect(props.onChanged).not.toHaveBeenCalled();
});

it.each(["POST", "conflict read"])(
  "releases the pending %s on timeout and refreshes on cancel",
  async (step) => {
    const { request, props, sheet, amount, done } = open();
    vi.useFakeTimers();
    function waitForAbort(signal: AbortSignal) {
      return new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(new Error("timeout")));
      });
    }
    if (step === "POST") {
      request.mockImplementationOnce((_, { signal }) => waitForAbort(signal));
    } else {
      request.mockResolvedValueOnce(stale());
      vi.mocked(getEvent).mockImplementationOnce((_, __, signal) => waitForAbort(signal!));
    }
    enter(amount, "12");
    await act(async () => {
      fireEvent.click(done);
      expect(props.onPending).toHaveBeenCalledWith(true);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    if (step === "conflict read") {
      expect(getEvent).toHaveBeenCalledWith(props.client, event.id, request.mock.calls[0][1].signal);
    }
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    expect(sheet.getByRole("alert").textContent).toMatch(/couldn’t confirm/i);
    expect(screen.getByRole("button", { name: /₹12/ })).toBeTruthy();
    expect(done.disabled).toBe(false);
    expect(props.onPending).toHaveBeenLastCalledWith(false);
    fireEvent.click(sheet.getByText("Cancel"));
    expect(props.onChanged).toHaveBeenCalledOnce();
    expect(props.onDismiss).not.toHaveBeenCalled();
  },
);

it("aborts a pending save on unmount and ignores a late success", async () => {
  const { user, request, props, view, amount, done } = open();
  const { response, finish } = pendingResponse();
  request.mockReturnValueOnce(response);
  enter(amount, "10");
  await user.click(done);
  const signal = request.mock.calls[0][1].signal;
  expect(signal.aborted).toBe(false);
  view.unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => finish(Response.json({ revision: 2 })));
  expect(props.onChanged).not.toHaveBeenCalled();
});

it("does not submit a previous rep’s draft under a new login", async () => {
  const { user, request, props, getSession, amount, done } = open();
  enter(amount, "12");
  getSession.mockResolvedValueOnce({
    data: { session: { user: { id: "other" }, access_token: "fixture" } },
  });
  await user.click(done);
  expect(props.recheck).toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: /₹12/ })).toBeTruthy();
});

it("keeps a completed quote local until the budget is saved and discards it on Cancel", async () => {
  const { user, request, props, sheet, amount, promise } = open();
  await user.type(promise, " this week");
  fireEvent.change(amount, { target: { value: "1.05" } });
  const nested = within(screen.getByRole("dialog", { name: "Quote details" }));
  await user.type(nested.getByLabelText("What’s included"), "Valet");
  await user.click(nested.getByText("Save"));
  expect(promise.value).toBe("Discuss menu this week");
  expect(sheet.getByText(/Valet/)).toBeTruthy();
  expect(sheet.queryByRole("button", { name: /Remove option/ })).toBeNull();
  expect(request).not.toHaveBeenCalled();
  await user.click(sheet.getByText("Cancel"));
  expect(props.onDismiss).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
});

it("does not confirm a lost response by price alone when the terms differ", async () => {
  const { user, request, props, sheet, amount, done } = open();
  fireEvent.change(amount, { target: { value: "1.05" } });
  const nested = within(screen.getByRole("dialog", { name: "Quote details" }));
  await user.type(nested.getByLabelText("What’s included"), "Valet");
  await user.click(nested.getByText("Save"));
  request.mockResolvedValueOnce(stale());
  vi.mocked(getEvent).mockResolvedValueOnce({
    ...event,
    revision: 2,
    quote: plainQuote(105),
  } as EventRecord);
  await user.click(done);
  expect(await sheet.findByRole("alert")).toBeTruthy();
  const command = JSON.parse(request.mock.calls[0][1].body);
  expect(command.quote.inclusions).toBe("Valet");
  expect(command).not.toHaveProperty("notes");
  expect(props.onChanged).not.toHaveBeenCalled();
});

it.each([true, false])(
  "only keeps a local quote on conflict if its terms were edited (%s)",
  async (edited) => {
    const { user, request, promise, done, sheet } = open(10000);
    if (edited) {
      await user.click(sheet.getByRole("button", { name: /₹100/ }));
      await user.type(editor().getByLabelText("What’s included"), "Tea");
      await user.click(editor().getByText("Done"));
    }
    await user.type(promise, " Friday");
    const colleague = { ...plainQuote(10000), gst: "included" as const, revision_note: "Discuss" };
    vi.mocked(getEvent).mockResolvedValueOnce({ ...event, revision: 2, quote: colleague } as EventRecord);
    request.mockResolvedValueOnce(stale()).mockResolvedValueOnce(Response.json({ revision: 3 }));
    await user.click(done);
    expect(sheet.getByRole("alert").textContent).toMatch(/Compare your edits/);
    await user.click(sheet.getByRole("checkbox"));
    await user.click(sheet.getByText("Replace with my edits"));
    const command = JSON.parse(request.mock.calls[1][1].body);
    expect(command.next_promise).toBe("Discuss menu Friday");
    expect(command.quote).toEqual(edited ? { ...plainQuote(10000), inclusions: "Tea" } : colleague);
  },
);

it("never claims a budget-only conflict resolves the quote history", async () => {
  const { request, user, budget, done, sheet } = open(undefined, true);
  fireEvent.change(budget, { target: { value: "5" } });
  vi.mocked(getEvent).mockResolvedValueOnce({
    ...event, revision: 2, quote_needs_review: true, next_promise: "Call",
  } as EventRecord);
  request.mockResolvedValueOnce(stale()).mockResolvedValueOnce(Response.json({ revision: 3 }));
  await user.click(done);
  await user.click(sheet.getByRole("checkbox", { name: "I’ve reviewed the saved pricing" }));
  await user.click(sheet.getByText("Replace with my edits"));
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    eventId: event.id, revision: 2, budget_paise: 500, next_promise: "Call",
  });
});

it("requires a fresh confirmation of ambiguous history after each change", async () => {
  const { request, user, amount, done, sheet, promise } = open(undefined, true);
  expect(sheet.getByRole("status").textContent).toContain("Check the quote history");
  expect(amount.value).toBe("");
  expect(done.disabled).toBe(false);
  enter(amount, "125");
  expect(done.disabled).toBe(true);
  const confirm = sheet.getByRole("checkbox", { name: /confirmed the event quote/ });
  await user.click(confirm);
  expect(done.disabled).toBe(false);
  await user.type(promise, " soon");
  expect(done.disabled).toBe(true);
  await user.click(confirm);
  request.mockResolvedValueOnce(Response.json({ revision: 2 }));
  await user.click(done);
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
    confirm_quote: true,
    quote: plainQuote(12500),
  });
});

it("recognizes the exact terms on a lost response and returns focus to the amount", async () => {
  const { user, request, done, sheet, props } = open(105);
  await user.click(sheet.getByRole("button", { name: /₹1.05/ }));
  const nested = within(screen.getByRole("dialog", { name: "Quote details" }));
  await user.type(nested.getByLabelText("What’s included"), "Room");
  await user.click(nested.getByText("Done"));
  expect(document.activeElement).toBe(sheet.getByRole("button", { name: /₹1.05/ }));
  request.mockResolvedValueOnce(stale());
  vi.mocked(getEvent).mockImplementationOnce(
    async () =>
      ({
        ...event,
        revision: 2,
        quote: JSON.parse(request.mock.calls[0][1].body).quote,
      }) as EventRecord,
  );
  await user.click(done);
  expect(props.onChanged).toHaveBeenCalledWith(true);
  expect(request).toHaveBeenCalledOnce();
});

it("keeps unchanged quotes clean and starts a new revision without the previous staff note", async () => {
  const { view, props, user, request } = open();
  const item = {
    ...plainQuote(105),
    revision_note: "Offer through Tuesday",
  };
  const saved = {
    ...event,
    quote: item,
  };
  view.rerender(<SavedPricing key="priced" {...props} event={saved} />);
  expect(screen.queryByRole("button", { name: /Remove option/ })).toBeNull();
  const row = screen.getByRole("button", { name: /₹1.05/ });
  await user.click(row);
  expect(editor().getByText(/Offer through Tuesday/)).toBeTruthy();
  expect((editor().getByLabelText(/Note for this change · Staff only/) as HTMLInputElement).value).toBe("");
  await user.click(editor().getByText("Done"));
  expect(props.onDirty).toHaveBeenLastCalledWith(false);
  await user.click(row);
  await user.type(editor().getByLabelText("What’s included"), "Room");
  await user.click(editor().getByText("Done"));
  request.mockResolvedValueOnce(Response.json({ revision: 2 }));
  await user.click(screen.getByText("Done"));
  expect(JSON.parse(request.mock.calls[0][1].body).quote.revision_note).toBeNull();
});
