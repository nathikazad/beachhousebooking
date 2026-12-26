// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SupabaseClient } from "@supabase/supabase-js";
import { stubDialog } from "../ui/stubDialog";
import { getEvent, type EventRecord } from "../../../utils/lib/crm/reads";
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
  notes: "Outside catering",
};

function open() {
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
    onDismiss: vi.fn(),
    onPending: vi.fn(),
    onDirty: vi.fn(),
    recheck: vi.fn(),
    subject: "rep",
  };
  const view = render(<SavedPricing {...props} />);
  const sheet = within(screen.getByRole("dialog"));
  const budget = sheet.getByLabelText("Customer budget (₹)") as HTMLInputElement;
  const done = sheet.getByText("Done") as HTMLButtonElement;
  return {
    user,
    request,
    props,
    view,
    sheet,
    budget,
    done,
    getSession,
  };
}

function enter(budget: HTMLInputElement, value: string) {
  fireEvent.change(budget, { target: { value } });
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

it("leaves event notes out of the shared pricing fields and summary", () => {
  const change = vi.fn();
  const view = render(<PricingSummary value={event} />);
  expect(screen.getByText("₹0")).toBeTruthy();
  expect(screen.queryByText(/quote/i)).toBeNull();
  expect(screen.queryByText(event.notes)).toBeNull();
  view.rerender(<PricingFields value={pricingDraft(event)} onChange={change} />);
  expect(screen.queryByDisplayValue(event.notes)).toBeNull();
  fireEvent.change(screen.getByLabelText("Customer budget (₹)"), { target: { value: "5" } });
  expect(change).toHaveBeenCalledWith({ ...pricingDraft(event), budget: "5" });
});

it("validates the customer budget and cancels without changing the record", async () => {
  const { user, request, props, sheet, budget, done } = open();
  expect(sheet.queryByLabelText(/quote/i)).toBeNull();
  enter(budget, "1.234");
  expect(done.disabled).toBe(true);
  expect(props.onDirty).toHaveBeenLastCalledWith(true);
  enter(budget, "");
  expect(done.disabled).toBe(false);
  await user.click(sheet.getByText("Cancel"));
  expect(props.onDismiss).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
});

it("clears a saved zero without sending other event fields", async () => {
  const { user, request, props, budget, done } = open();
  request.mockResolvedValueOnce(Response.json({ revision: 2 }));
  enter(budget, "");
  await user.click(done);
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    eventId: event.id,
    revision: 1,
    budget_paise: null,
  });
  expect(props.onChanged).toHaveBeenCalledWith(true);
});

it("leaves an unchanged budget alone", async () => {
  const { user, request, props, budget, done } = open();
  enter(budget, "0.00");
  await user.click(done);
  expect(props.onDismiss).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
});

it("preserves the draft on failure and guards the pending save", async () => {
  const { user, request, props, sheet, budget, done } = open();
  enter(budget, "₹3,25,000.05");
  request.mockRejectedValueOnce(new Error("offline"));
  await user.click(done);
  expect(await sheet.findByRole("alert")).toBeTruthy();
  expect(budget.value).toBe("₹3,25,000.05");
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
    budget_paise: 32500005,
  });
  await act(async () => finish(Response.json({ revision: 2 })));
  expect(props.onChanged).toHaveBeenCalledOnce();
  expect(props.onPending).toHaveBeenLastCalledWith(false);
});

it("requires review of the saved budget before overwriting a concurrent change", async () => {
  const { user, request, props, sheet, budget, done, view } = open();
  const current = { ...event, revision: 2, budget_paise: 25000 };
  enter(budget, "800");
  view.rerender(<SavedPricing {...props} event={current} />);
  request.mockResolvedValueOnce(stale()).mockResolvedValueOnce(Response.json({ revision: 3 }));
  vi.mocked(getEvent).mockResolvedValueOnce(current as unknown as EventRecord);
  await user.click(done);
  expect(JSON.parse(request.mock.calls[0][1].body).revision).toBe(1);
  expect(sheet.getByText("₹250")).toBeTruthy();
  expect(budget.value).toBe("800");
  const replace = sheet.getByText("Replace with my edits") as HTMLButtonElement;
  expect(replace.disabled).toBe(true);
  await user.click(sheet.getByRole("checkbox"));
  enter(budget, "900");
  expect(replace.disabled).toBe(true);
  await user.click(sheet.getByRole("checkbox"));
  await user.click(replace);
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    eventId: event.id,
    revision: 2,
    budget_paise: 90000,
  });
  expect(props.onChanged).toHaveBeenCalledWith(true);
});

it("recognizes a committed budget on retry even if other details changed", async () => {
  const { user, request, props, budget, done } = open();
  enter(budget, "450.05");
  request.mockRejectedValueOnce(new Error("lost")).mockResolvedValueOnce(stale());
  vi.mocked(getEvent).mockResolvedValueOnce({
    ...event,
    revision: 3,
    budget_paise: 45005,
    notes: "Changed",
  } as unknown as EventRecord);
  await user.click(done);
  await user.click(done);
  expect(props.onChanged).toHaveBeenCalledWith(true);
});

it.each(["POST", "conflict read"])(
  "releases the pending %s on timeout and refreshes on cancel",
  async (step) => {
    const { request, props, sheet, budget, done } = open();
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
    enter(budget, "12");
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
    expect(budget.value).toBe("12");
    expect(done.disabled).toBe(false);
    expect(props.onPending).toHaveBeenLastCalledWith(false);
    fireEvent.click(sheet.getByText("Cancel"));
    expect(props.onChanged).toHaveBeenCalledOnce();
    expect(props.onDismiss).not.toHaveBeenCalled();
  },
);

it("aborts a pending save on unmount and ignores a late success", async () => {
  const { user, request, props, view, budget, done } = open();
  const { response, finish } = pendingResponse();
  request.mockReturnValueOnce(response);
  enter(budget, "10");
  await user.click(done);
  const signal = request.mock.calls[0][1].signal;
  expect(signal.aborted).toBe(false);
  view.unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => finish(Response.json({ revision: 2 })));
  expect(props.onChanged).not.toHaveBeenCalled();
});

it("does not submit a previous rep’s draft under a new login", async () => {
  const { user, request, props, getSession, budget, done } = open();
  enter(budget, "12");
  getSession.mockResolvedValueOnce({
    data: { session: { user: { id: "other" }, access_token: "fixture" } },
  });
  await user.click(done);
  expect(props.recheck).toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  expect(budget.value).toBe("12");
});
