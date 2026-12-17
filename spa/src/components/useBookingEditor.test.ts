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
    expect(result.current.ready).toBe(false);
    expect(api.createBooking).not.toHaveBeenCalled();
    expect(api.deleteBooking).not.toHaveBeenCalled();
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
});
