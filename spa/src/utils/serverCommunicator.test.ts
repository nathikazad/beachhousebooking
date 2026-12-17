import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bookingListCacheKey,
  invalidateBookingListCache,
  readBookingListCache,
  writeBookingListCache,
} from "./lib/bookingListCache";
import {
  clearBookingHistoryCache,
} from "./lib/bookingHistoryCache";
import { BookingDB, BookingForm } from "./lib/bookingType";
import {
  calendarViewCacheKey,
  clearCalendarViewCache,
  readCalendarViewCache,
  refreshCalendarViewCache,
} from "./lib/calendarViewCache";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("./supabase/client", () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: mocks.maybeSingle,
        })),
      })),
    })),
  },
}));

import {
  BookingNotFoundError,
  createBooking,
  deleteBooking,
  getDateAvailability,
  getBookingHistory,
  getLatestBookingHistory,
  refreshLatestBookingHistory,
} from "./serverCommunicator";

describe("booking list cache invalidation", () => {
  const cacheKey = bookingListCacheKey("bookings", {});

  beforeEach(() => {
    vi.clearAllMocks();
    invalidateBookingListCache();
    clearBookingHistoryCache();
    clearCalendarViewCache();
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "token" } },
    });
    mocks.maybeSingle.mockResolvedValue({
      data: {
        id: 42,
        history: [{} as BookingDB],
        history_count: 1,
        cost_items: [],
        payments: [],
        security_deposit: null,
      },
      error: null,
    });
    vi.unstubAllGlobals();
  });

  it("keeps list rows cached after a read-only booking view", async () => {
    writeBookingListCache(cacheKey, [{} as BookingDB]);
    await getLatestBookingHistory({ bookingId: 42 });

    expect(readBookingListCache(cacheKey)).toHaveLength(1);
    expect(mocks.maybeSingle).toHaveBeenCalledOnce();
  });

  it("sends the original revision only on edits and deletes", async () => {
    const send = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ bookingId: 42 }),
    });
    vi.stubGlobal("fetch", send);
    await createBooking({ notes: "New" } as BookingForm);
    await createBooking({ bookingId: 42, notes: "Edit" } as BookingForm, 3);
    await deleteBooking(42, 4);
    expect(send.mock.calls.map(([, options]) => [options.method, JSON.parse(options.body)])).toEqual([
      ["POST", { notes: "New" }],
      ["POST", { bookingId: 42, notes: "Edit", expectedRevision: 3 }],
      ["DELETE", { bookingId: 42, expectedRevision: 4 }],
    ]);
  });

  it("rejects stale deletes and edits and drops stale reads", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: "BOOKING_STALE", message: "Changed elsewhere" }),
    }));
    await getLatestBookingHistory({ bookingId: 42 });
    await expect(deleteBooking(42, 1)).rejects.toMatchObject({ code: "BOOKING_STALE" });
    await getLatestBookingHistory({ bookingId: 42 });
    await expect(createBooking({ bookingId: 42 } as BookingForm, 1)).rejects.toThrow("Changed elsewhere");
    await getLatestBookingHistory({ bookingId: 42 });
    expect(mocks.maybeSingle).toHaveBeenCalledTimes(3);
  });

  it.each([[503, "BOOKING_BUSY"], [400, "INVALID_BOOKING"]] as const)(
    "allows the same revision to retry after a %s rejection", async (status, error) => {
      const send = vi.fn()
        .mockResolvedValueOnce({ ok: false, status, json: async () => ({ error, message: "Nothing saved" }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ bookingId: 42 }) });
      vi.stubGlobal("fetch", send);
      const draft = { bookingId: 42, notes: "Retained" } as BookingForm;
      await expect(createBooking(draft, 7)).rejects.toMatchObject({ code: error });
      expect(send).toHaveBeenCalledOnce();
      await expect(createBooking(draft, 7)).resolves.toBe(42);
      for (const [, options] of send.mock.calls) {
        expect(JSON.parse(options.body)).toEqual({ ...draft, expectedRevision: 7 });
      }
    }
  );

  it("distinguishes a missing booking from a failed connection on a fresh edit read", async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: null, error: new Error("Offline") });
    await expect(refreshLatestBookingHistory(42)).rejects.toBeInstanceOf(BookingNotFoundError);
    await expect(refreshLatestBookingHistory(42)).rejects.toThrow("Offline");
  });

  it("does not contact an external calendar from an isolated Booking worktree", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    try {
      for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
        vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", `http://${host}:4000`);
        await expect(getDateAvailability("Castle", 1, 2027)).resolves.toEqual({});
      }
      expect(send).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("loads authenticated booking history directly from Supabase", async () => {
    mocks.maybeSingle.mockResolvedValueOnce({
      data: {
        id: 42,
        history: [{} as BookingDB, {} as BookingDB],
        history_count: 2,
        cost_items: [],
        payments: [],
        security_deposit: null,
      },
      error: null,
    });

    const history = await getBookingHistory({ bookingId: 42 });

    expect(history).toHaveLength(2);
    expect(mocks.maybeSingle).toHaveBeenCalledOnce();
  });

  it("clears list rows but retains calendar data after a successful create or update", async () => {
    const calendarKey = calendarViewCacheKey(new Date(2026, 7, 1));
    writeBookingListCache(cacheKey, [{} as BookingDB]);
    await refreshCalendarViewCache(calendarKey, async () => [
      { bookingId: 41 } as BookingDB,
    ]);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ bookingId: "42" }),
      })
    );

    await createBooking({} as BookingForm);

    expect(readBookingListCache(cacheKey)).toBeNull();
    expect(readCalendarViewCache(calendarKey)).toEqual([
      { bookingId: 41 } as BookingDB,
    ]);
  });
});
