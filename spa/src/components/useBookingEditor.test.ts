// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookingDB, defaultForm } from "../utils/lib/bookingType";
import { useBookingEditor } from "./useBookingEditor";

const api = vi.hoisted(() => ({
  createBooking: vi.fn(),
  deleteBooking: vi.fn(),
  refreshLatestBookingHistory: vi.fn(),
  getBookingHistory: vi.fn(),
  BookingNotFoundError: class extends Error {},
  BookingWriteError: class extends Error {
    constructor(message: string, readonly code: string) { super(message); }
  },
}));
vi.mock("../utils/serverCommunicator", () => api);

const original = { ...defaultForm(), bookingId: 42, encodingVersion: 2, notes: "Original", paid: 4000 } as BookingDB;
const snapshot = { history: [original], historyCount: 2 };

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function edit() {
  api.refreshLatestBookingHistory.mockResolvedValueOnce(snapshot);
  const { result } = renderHook(() => useBookingEditor(42));
  await waitFor(() => expect(result.current.ready).toBe(true));
  act(() => result.current.setFormState(state => ({
    ...state,
    form: { ...state.form, notes: "My draft" },
  })));
  return result;
}

describe("Booking editing session", () => {
  it("does not turn an unresolved or failed detail read into a create or delete", async () => {
    let reject!: (error: Error) => void;
    api.refreshLatestBookingHistory.mockReturnValue(new Promise((_, fail) => { reject = fail; }));
    const { result } = renderHook(() => useBookingEditor(42));
    await act(async () => {
      await result.current.write("save", vi.fn());
      await result.current.write("delete", vi.fn());
      reject(new Error("offline"));
    });
    expect(result.current.loadFailed).toBe(true);
    expect(result.current.missing).toBe(false);
    expect(result.current.ready).toBe(false);
    expect(api.createBooking).not.toHaveBeenCalled();
    expect(api.deleteBooking).not.toHaveBeenCalled();
  });

  it("explains an already deleted booking on reload and prevents writes", async () => {
    api.refreshLatestBookingHistory.mockRejectedValueOnce(new api.BookingNotFoundError("Booking not found"));
    const { result } = renderHook(() => useBookingEditor(42));
    await waitFor(() => expect(result.current.missing).toBe(true));
    expect(result.current.ready).toBe(false);
    await act(() => result.current.write("save", vi.fn()));
    expect(api.createBooking).not.toHaveBeenCalled();
  });

  it.each([
    { history: [], historyCount: 1 },
    { history: [original], historyCount: 0 },
    { history: [{ ...original, bookingId: 71 }], historyCount: 2 },
  ])("rejects an incomplete or mismatched record", async (read) => {
    api.refreshLatestBookingHistory.mockResolvedValueOnce(read);
    const { result } = renderHook(() => useBookingEditor(42));
    await waitFor(() => expect(result.current.loadFailed).toBe(true));
    expect(result.current.ready).toBe(false);
  });

  it("keeps prior versions read-only and returns to the exact draft and revision", async () => {
    const result = await edit();
    const done = vi.fn();
    api.getBookingHistory.mockResolvedValueOnce([{ ...original, notes: "Earlier" }, original]);
    await act(() => result.current.moveFormState("previous"));
    expect(result.current.formState.form.notes).toBe("Earlier");
    expect(result.current.missingHistoricalAmounts).toBe(true);
    await act(async () => {
      await result.current.write("delete", done);
      await result.current.write("save", done);
      result.current.setFormState(s => ({ ...s, form: { ...s.form, notes: "Wrong draft" } }));
    });
    expect(api.createBooking).not.toHaveBeenCalled();
    expect(api.deleteBooking).not.toHaveBeenCalled();
    await act(() => result.current.moveFormState("next"));
    expect(result.current.missingHistoricalAmounts).toBe(false);
    api.createBooking.mockResolvedValueOnce(42);
    await act(() => result.current.write("save", done));
    expect(api.createBooking).toHaveBeenCalledWith({ ...original, notes: "My draft" }, 2);
    expect(done).toHaveBeenCalledWith(42);
  });

  it("keeps embedded historical amounts visible without authorizing a write", async () => {
    const result = await edit();
    api.getBookingHistory.mockResolvedValueOnce([{ ...original, encodingVersion: 1, paid: 2000 }, original]);
    await act(() => result.current.moveFormState("previous"));
    expect(result.current.viewingHistory).toBe(true);
    expect(result.current.missingHistoricalAmounts).toBe(false);
    expect(result.current.formState.form.paid).toBe(2000);
    act(() => result.current.returnToDraft());
    expect(result.current.formState.form.paid).toBe(4000);
  });

  it("never adopts a newer revision on history navigation, stale save or failed delete", async () => {
    const result = await edit();
    const done = vi.fn();
    api.getBookingHistory.mockResolvedValueOnce([original, original, { ...original, paid: 5000 }]);
    await act(() => result.current.moveFormState("previous"));
    expect(result.current.error?.code).toBe("BOOKING_STALE");
    expect(result.current.viewingHistory).toBe(false);
    act(() => result.current.clearError());
    api.createBooking.mockRejectedValueOnce(new api.BookingWriteError("Reload", "BOOKING_STALE"));
    await act(() => result.current.write("save", done));
    expect(api.createBooking).toHaveBeenCalledWith({ ...original, notes: "My draft" }, 2);
    expect(result.current.error?.code).toBe("BOOKING_STALE");
    act(() => result.current.clearError());
    api.deleteBooking.mockRejectedValueOnce(new Error("Network error"));
    await act(() => result.current.write("delete", done));
    expect(api.deleteBooking).toHaveBeenCalledWith(42, 2);
    expect(result.current.error?.code).toBe("UNKNOWN");
    expect(result.current.formState.form.notes).toBe("My draft");
    expect(done).not.toHaveBeenCalled();
  });

  it("cannot submit a second create while the first request is pending", async () => {
    const { result } = renderHook(() => useBookingEditor());
    const done = vi.fn();
    api.createBooking.mockResolvedValueOnce(43);
    await act(async () => {
      await Promise.all([result.current.write("save", done), result.current.write("save", done)]);
    });
    expect(api.createBooking).toHaveBeenCalledTimes(1);
    expect(api.createBooking).toHaveBeenCalledWith(expect.objectContaining({ bookingId: undefined }), undefined);
    expect(done).toHaveBeenCalledOnce();
  });

  it("keeps a confirmed create locked while navigating and after a cancelled transition", async () => {
    const { result } = renderHook(() => useBookingEditor());
    api.createBooking.mockResolvedValueOnce(43);
    let finish!: (success: boolean) => void;
    const navigate = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    let first!: Promise<void>;
    await act(async () => { first = result.current.write("save", navigate); });
    expect(navigate).toHaveBeenCalledWith(43);
    expect(result.current.loading).toBe(true);
    await act(async () => {
      await result.current.write("save", vi.fn());
      finish(false);
      await first;
    });
    expect(result.current.navigationFailed).toEqual({ action: "save", id: 43 });
    expect(result.current.error).toBeUndefined();
    await act(() => result.current.write("save", vi.fn()));
    expect(api.createBooking).toHaveBeenCalledOnce();
  });

  it("keeps a new Event separate until apply and ignores a late apply after cancellation", () => {
    const { result } = renderHook(() => useBookingEditor());
    act(() => result.current.setFormState(state => ({
      ...state,
      form: { ...state.form, bookingType: "Event", status: "Quotation" },
    })));
    act(() => result.current.openEvent());
    act(() => result.current.eventForm!.handleDateChange("startDateTime", "2031-12-31T06:00:00.000Z"));
    expect(result.current.eventForm!.event.endDateTime).toBe("2032-01-01T06:00:00.000Z");
    const previous = result.current.eventForm!;
    act(() => previous.cancelAddEvent());
    act(() => result.current.openEvent());
    act(() => previous.onAddEvent());
    expect(result.current.formState.form.events).toEqual([]);
    expect(result.current.eventForm!.edited).toBe(false);
    expect(result.current.eventForm!.event.startDateTime).toBe("");
    act(() => result.current.eventForm!.handleDateChange("startDateTime", "2032-01-12T06:00:00.000Z"));
    act(() => result.current.eventForm!.handleDateChange("endDateTime", "2032-01-12T14:00:00.000Z"));
    const draft = result.current.eventForm!.event;
    act(() => result.current.eventForm!.onAddEvent());
    expect(draft.eventId).toBeUndefined();
    expect(result.current.formState.form.events).toEqual([{ ...draft, eventId: expect.any(Number) }]);
    expect(result.current.formState.form.endDateTime).toBe("2032-01-12T14:00:00.000Z");
  });

  it("updates an existing Event without an ID in place and keeps its costs exactly once", () => {
    const { result } = renderHook(() => useBookingEditor());
    act(() => result.current.openEvent());
    const legacy = {
      ...result.current.eventForm!.event,
      startDateTime: "2032-01-12T06:00:00.000Z", endDateTime: "2032-01-12T14:00:00.000Z",
      eventName: "Before", finalCost: 1000, costs: [{ name: "Venue", amount: 1000 }],
    };
    act(() => result.current.eventForm!.cancelAddEvent());
    act(() => result.current.setFormState(state => ({
      ...state, form: { ...state.form, bookingType: "Event", events: [legacy], totalCost: 1000 },
    })));
    act(() => result.current.openEvent(0));
    act(() => result.current.eventForm!.setEvent(event => ({ ...event, eventName: "After" })));
    act(() => result.current.eventForm!.onAddEvent());
    expect(result.current.formState.form.events).toEqual([
      { ...legacy, eventName: "After", eventId: expect.any(Number) },
    ]);
    expect(result.current.formState.form.totalCost).toBe(1000);
  });
});
