import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearBookingHistoryCache,
  invalidateBookingHistoryCache,
  loadLatestBookingCached,
  loadBookingHistoryCached,
  readBookingHistoryCache,
  refreshLatestBookingCached,
} from "./bookingHistoryCache";
import { BookingDB, Property } from "./bookingType";
import { readOfflineBookingHistory } from "./offlineBookingStore";

vi.mock("./offlineBookingStore", () => ({
  readOfflineBookingHistory: vi.fn(async () => null),
  writeOfflineBookingHistory: vi.fn(async () => undefined),
}));

function delayedOfflineRead() {
  let finish!: (snapshot: { history: BookingDB[]; historyCount: number }) => void;
  vi.mocked(readOfflineBookingHistory).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  return () => finish({ history: [booking("Saved")], historyCount: 1 });
}

function booking(name = "Original"): BookingDB {
  return {
    bookingId: 42,
    bookingType: "Stay",
    client: { name, phone: "123" },
    numberOfGuests: 2,
    notes: "",
    properties: [Property.Castle],
    status: "Confirmed",
    startDateTime: "2026-08-01T10:00:00.000Z",
    endDateTime: "2026-08-02T10:00:00.000Z",
    events: [],
    costs: [],
    totalCost: 1000,
    payments: [],
    paymentMethod: "Cash",
    starred: false,
    paid: 0,
    outstanding: 1000,
    tax: 0,
    afterTaxTotal: 1000,
    securityDeposit: {
      originalSecurityAmount: 0,
      paymentMethod: "Cash",
      amountReturned: 0,
      dateReturned: undefined,
    },
    createdDateTime: "2026-07-01T10:00:00.000Z",
    createdBy: { id: "user-1", name: "Tester" },
    updatedDateTime: "2026-07-01T10:00:00.000Z",
    updatedBy: { id: "user-1", name: "Tester" },
    encodingVersion: 2,
  };
}

describe("booking history cache", () => {
  beforeEach(() => {
    clearBookingHistoryCache();
  });

  it("loads a booking only once across detail and edit reads", async () => {
    const loader = vi.fn(async () => [booking()]);

    await loadBookingHistoryCached(42, loader);
    await loadBookingHistoryCached(42, loader);

    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("deduplicates simultaneous mobile and desktop requests", async () => {
    let resolveLoader: ((history: BookingDB[]) => void) | undefined;
    const loader = vi.fn(
      () =>
        new Promise<BookingDB[]>((resolve) => {
          resolveLoader = resolve;
        })
    );

    const mobileRequest = loadBookingHistoryCached(42, loader);
    const desktopRequest = loadBookingHistoryCached(42, loader);
    resolveLoader?.([booking()]);

    await expect(mobileRequest).resolves.toHaveLength(1);
    await expect(desktopRequest).resolves.toHaveLength(1);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("deduplicates simultaneous latest-version requests", async () => {
    const loader = vi.fn(async () => ({
      history: [booking("Latest")],
      historyCount: 4,
    }));

    const mobileRequest = loadLatestBookingCached(42, loader);
    const desktopRequest = loadLatestBookingCached(42, loader);

    await expect(mobileRequest).resolves.toMatchObject({
      historyCount: 4,
    });
    await expect(desktopRequest).resolves.toMatchObject({
      historyCount: 4,
    });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("reports whether a latest booking came from the network or cache", async () => {
    const firstSource = vi.fn();
    const secondSource = vi.fn();

    await loadLatestBookingCached(
      42,
      async () => ({ history: [booking("Latest")], historyCount: 1 }),
      firstSource,
    );
    await loadLatestBookingCached(42, vi.fn(), secondSource);

    expect(firstSource).toHaveBeenCalledWith("network");
    expect(secondSource).toHaveBeenCalledWith("latest-cache");
  });

  it("serves the latest version from a complete cached history", async () => {
    await loadBookingHistoryCached(42, async () => [
      booking("Original"),
      booking("Latest"),
    ]);
    const latestLoader = vi.fn();

    const result = await loadLatestBookingCached(42, latestLoader);

    expect(result.history).toHaveLength(1);
    expect(result.history[0].client.name).toBe("Latest");
    expect(result.historyCount).toBe(2);
    expect(latestLoader).not.toHaveBeenCalled();
  });

  it("fetches complete history after caching only the latest version", async () => {
    await loadLatestBookingCached(42, async () => ({
      history: [booking("Latest")],
      historyCount: 3,
    }));
    const historyLoader = vi.fn(async () => [
      booking("Original"),
      booking("Second"),
      booking("Latest"),
    ]);

    const result = await loadBookingHistoryCached(42, historyLoader);

    expect(result).toHaveLength(3);
    expect(historyLoader).toHaveBeenCalledTimes(1);
  });

  it("returns clones so unsaved edits cannot change cached details", async () => {
    const editHistory = await loadBookingHistoryCached(
      42,
      async () => [booking()]
    );
    editHistory[0].client.name = "Unsaved edit";

    expect(readBookingHistoryCache(42)?.[0].client.name).toBe(
      "Original"
    );
  });

  it("reloads after a successful mutation invalidates the booking", async () => {
    const loader = vi
      .fn<() => Promise<BookingDB[]>>()
      .mockResolvedValueOnce([booking()])
      .mockResolvedValueOnce([booking("Updated")]);

    await loadBookingHistoryCached(42, loader);
    invalidateBookingHistoryCache(42);
    const refreshed = await loadBookingHistoryCached(42, loader);

    expect(loader).toHaveBeenCalledTimes(2);
    expect(refreshed[0].client.name).toBe("Updated");
  });

  it("does not cache a failed request", async () => {
    const loader = vi
      .fn<() => Promise<BookingDB[]>>()
      .mockRejectedValueOnce(new Error("Network failed"))
      .mockResolvedValueOnce([booking()]);

    await expect(loadBookingHistoryCached(42, loader)).rejects.toThrow(
      "Network failed"
    );
    await expect(loadBookingHistoryCached(42, loader)).resolves.toHaveLength(
      1
    );
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("keeps the saved detail for both layouts after an early network error, never for editing", async () => {
    const finish = delayedOfflineRead();
    const offline = vi.fn().mockRejectedValue(new Error("Offline"));
    const mobile = loadLatestBookingCached(42, offline);
    const desktop = loadLatestBookingCached(42, offline);
    await expect(refreshLatestBookingCached(42, offline)).rejects.toThrow("Offline");
    finish();
    for (const read of [mobile, desktop]) {
      expect((await read).history[0].client.name).toBe("Saved");
    }
    expect(offline).toHaveBeenCalledOnce();
    await expect(refreshLatestBookingCached(42, offline)).rejects.toThrow("Offline");
    expect(offline).toHaveBeenCalledTimes(2);
  });

  it("handles a late complete saved history after a fast failed refresh", async () => {
    const finish = delayedOfflineRead();
    const offline = vi.fn().mockRejectedValue(new Error("Offline"));
    const first = loadBookingHistoryCached(42, offline);
    const second = loadBookingHistoryCached(42, offline);
    await new Promise(resolve => setTimeout(resolve, 0));
    finish();
    (await first)[0].client.name = "Should be private";
    expect((await second)[0].client.name).toBe("Saved");
    expect(readBookingHistoryCache(42)?.[0].client.name).toBe("Saved");
    expect(offline).toHaveBeenCalledOnce();
  });

  it("does not revive a delayed saved detail or history after invalidation", async () => {
    const finishDetail = delayedOfflineRead();
    const finishHistory = delayedOfflineRead();
    const offline = vi.fn().mockRejectedValue(new Error("Offline"));
    const detail = loadLatestBookingCached(42, offline);
    const full = loadBookingHistoryCached(42, offline);
    await new Promise(resolve => setTimeout(resolve, 0));
    invalidateBookingHistoryCache(42);
    await refreshLatestBookingCached(42, async () => ({ history: [booking("Winner")], historyCount: 2 }));
    finishDetail();
    finishHistory();
    await expect(detail).rejects.toThrow("Offline");
    await expect(full).rejects.toThrow("Offline");
    expect(readBookingHistoryCache(42)).toBeNull();
    expect((await loadLatestBookingCached(42, vi.fn())).history[0].client.name).toBe("Winner");
  });

  it("never authorizes a summary or treats it as the complete history", async () => {
    vi.mocked(readOfflineBookingHistory).mockResolvedValueOnce({ history: [booking()], historyCount: 0 });
    const offline = vi.fn().mockRejectedValue(new Error("Offline"));
    await expect(loadBookingHistoryCached(42, offline)).rejects.toThrow("Offline");
    expect(readBookingHistoryCache(42)).toBeNull();
    await expect(refreshLatestBookingCached(42, offline)).rejects.toThrow("Offline");
  });

  it("ignores a detached history request arriving after a save", async () => {
    let finish!: (value: BookingDB[]) => void;
    const old = loadBookingHistoryCached(42, () => new Promise(resolve => { finish = resolve; }));
    invalidateBookingHistoryCache(42);
    await refreshLatestBookingCached(42, async () => ({ history: [booking("Winner")], historyCount: 2 }));
    finish([booking()]);
    await old;
    expect(readBookingHistoryCache(42)).toBeNull();
    expect((await loadLatestBookingCached(42, vi.fn())).history[0].client.name).toBe("Winner");
  });

  it("drops shorter cached histories and never revives an invalidated read", async () => {
    await loadBookingHistoryCached(42, async () => [booking()]);
    await refreshLatestBookingCached(42, async () => ({ history: [booking("Winner")], historyCount: 2 }));
    expect(readBookingHistoryCache(42)).toBeNull();
    let finish!: () => void;
    const old = refreshLatestBookingCached(42, async () => {
      await new Promise<void>(resolve => { finish = resolve; });
      return { history: [booking("Old")], historyCount: 2 };
    });
    invalidateBookingHistoryCache(42);
    await refreshLatestBookingCached(42, async () => ({ history: [booking("New")], historyCount: 3 }));
    finish();
    await old;
    expect((await loadLatestBookingCached(42, vi.fn())).history[0].client.name).toBe("New");
  });
});
