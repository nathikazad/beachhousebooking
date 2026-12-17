import { BookingDB } from "./bookingType";
import {
  readOfflineBookingHistory,
  writeOfflineBookingHistory,
} from "./offlineBookingStore";

type BookingHistoryLoader = () => Promise<BookingDB[]>;
export interface BookingHistorySnapshot {
  history: BookingDB[];
  historyCount: number;
}
type LatestBookingLoader = () => Promise<BookingHistorySnapshot>;
export type BookingCacheSource =
  | "history-cache"
  | "latest-cache"
  | "inflight"
  | "network";
type BookingCacheSourceObserver = (source: BookingCacheSource) => void;

interface BookingRequest<T> {
  network: Promise<T>;
  readOnly?: Promise<T>;
}

const bookingHistoryCache = new Map<number, BookingDB[]>();
const bookingHistoryRequests = new Map<number, BookingRequest<BookingDB[]>>();
const latestBookingCache = new Map<number, BookingHistorySnapshot>();
const latestBookingRequests = new Map<number, BookingRequest<BookingHistorySnapshot>>();

// The editor only uses network. Both Details layouts may also use the same
// saved copy. A quick network failure must not detach a slower IndexedDB read.
function startRequest<T>(
  bookingId: number,
  requests: Map<number, BookingRequest<T>>,
  loader: () => Promise<T>,
  onFresh: (value: T) => void,
): BookingRequest<T> {
  const request: BookingRequest<T> = {
    network: loader().then((value) => {
      if (requests.get(bookingId) === request) onFresh(value);
      return value;
    }),
  };
  requests.set(bookingId, request);
  function finish() {
    if (requests.get(bookingId) === request) requests.delete(bookingId);
  }
  void request.network.then(finish, () => {
    if (request.readOnly) void request.readOnly.then(finish, finish);
    else finish();
  });
  return request;
}

function withOfflineFallback<T>(
  bookingId: number,
  requests: Map<number, BookingRequest<T>>,
  request: BookingRequest<T>,
  accept: (saved: BookingHistorySnapshot) => T | undefined,
): Promise<T> {
  if (!request.readOnly) {
    const saved = readOfflineBookingHistory(bookingId).catch(() => null).then(snapshot => {
      if (snapshot && requests.get(bookingId) === request) {
        return accept(snapshot) ?? request.network;
      }
      return request.network;
    });
    request.readOnly = Promise.race([request.network.catch(() => saved), saved]);
  }
  return request.readOnly;
}

function cloneHistory(history: BookingDB[]): BookingDB[] {
  return structuredClone(history);
}

function cloneSnapshot(
  snapshot: BookingHistorySnapshot
): BookingHistorySnapshot {
  return structuredClone(snapshot);
}

export function readBookingHistoryCache(
  bookingId: number
): BookingDB[] | null {
  const history = bookingHistoryCache.get(bookingId);
  return history ? cloneHistory(history) : null;
}

export function writeBookingHistoryCache(
  bookingId: number,
  history: BookingDB[]
): void {
  bookingHistoryCache.set(bookingId, cloneHistory(history));
  const latest = history[history.length - 1];
  if (latest) {
    latestBookingCache.set(bookingId, {
      history: [structuredClone(latest)],
      historyCount: history.length,
    });
  }
  void writeOfflineBookingHistory(bookingId, history).catch(() => undefined);
}

export function invalidateBookingHistoryCache(bookingId: number): void {
  bookingHistoryCache.delete(bookingId);
  bookingHistoryRequests.delete(bookingId);
  latestBookingCache.delete(bookingId);
  latestBookingRequests.delete(bookingId);
}

export async function loadLatestBookingCached(
  bookingId: number,
  loader: LatestBookingLoader,
  observeSource?: BookingCacheSourceObserver,
): Promise<BookingHistorySnapshot> {
  const fullHistory = readBookingHistoryCache(bookingId);
  if (fullHistory) {
    observeSource?.("history-cache");
    return {
      history: [fullHistory[fullHistory.length - 1]],
      historyCount: fullHistory.length,
    };
  }

  const cached = latestBookingCache.get(bookingId);
  if (cached) {
    observeSource?.("latest-cache");
    return cloneSnapshot(cached);
  }

  const existing = latestBookingRequests.get(bookingId);
  observeSource?.(existing ? "inflight" : "network");
  const request = existing ?? requestLatest(bookingId, loader);
  return withOfflineFallback(bookingId, latestBookingRequests, request, stored => {
    const newer = latestBookingCache.get(bookingId);
    if (newer && newer.historyCount >= stored.historyCount) return newer;
    latestBookingCache.set(bookingId, cloneSnapshot(stored));
    observeSource?.("latest-cache");
    return stored;
  }).then(cloneSnapshot);
}

export async function loadBookingHistoryCached(
  bookingId: number,
  loader: BookingHistoryLoader
): Promise<BookingDB[]> {
  const cached = readBookingHistoryCache(bookingId);
  if (cached) return cached;

  const currentCount = () => latestBookingCache.get(bookingId)?.historyCount ?? 0;
  const request = bookingHistoryRequests.get(bookingId) ??
    startRequest(bookingId, bookingHistoryRequests, loader, history => {
      if (history.length >= currentCount()) writeBookingHistoryCache(bookingId, history);
    });
  return withOfflineFallback(bookingId, bookingHistoryRequests, request, stored => {
    if (stored.historyCount !== stored.history.length || stored.historyCount < currentCount()) return;
    bookingHistoryCache.set(bookingId, cloneHistory(stored.history));
    return stored.history;
  }).then(cloneHistory);
}

export async function refreshLatestBookingCached(
  bookingId: number,
  loader: LatestBookingLoader
): Promise<BookingHistorySnapshot> {
  const request = latestBookingRequests.get(bookingId) ?? requestLatest(bookingId, loader);
  return request.network.then(cloneSnapshot);
}

function requestLatest(bookingId: number, loader: LatestBookingLoader) {
  return startRequest(bookingId, latestBookingRequests, loader, snapshot => {
    const full = bookingHistoryCache.get(bookingId);
    if (full && full.length > snapshot.historyCount) return;
    if (full && full.length < snapshot.historyCount) bookingHistoryCache.delete(bookingId);
    latestBookingCache.set(bookingId, cloneSnapshot(snapshot));
    void writeOfflineBookingHistory(
      bookingId,
      snapshot.history,
      snapshot.historyCount
    ).catch(() => undefined);
  });
}

export function clearBookingHistoryCache(): void {
  bookingHistoryCache.clear();
  bookingHistoryRequests.clear();
  latestBookingCache.clear();
  latestBookingRequests.clear();
}
