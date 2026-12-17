// The Pages Router replaces arbitrary history.state properties on popstate,
// but keeps each entry's key. Keep one bookmark, never the customer record.
type Position = {
  staffId: string;
  month: string;
  id: string;
  anchor?: string;
  next?: string;
  previous?: string;
  top: number;
  offset: number;
};
const key = "crm-events-position";
let memory: (Position & TimelineEntry) | undefined;

// Next's key restores the row. The browser's key survives a detail reload
// and lets us check where a single Back would actually land.
type TimelineEntry = { entry?: string; browserKey?: string };
type BrowserNavigation = {
  currentEntry: { index: number; key: string } | null;
  entries(): { key: string; url: string | null }[];
};

function browserNavigation() {
  const navigation = (window as Window & { navigation?: BrowserNavigation }).navigation;
  return typeof navigation?.entries === "function" ? navigation : undefined;
}

export function timelineEntry(): TimelineEntry {
  return { entry: history.state?.key, browserKey: browserNavigation()?.currentEntry?.key };
}

export function rememberPosition(position: Position, entry = timelineEntry()) {
  memory = { ...position, ...entry };
  try {
    sessionStorage.setItem(key, JSON.stringify(memory));
  } catch {
    // Storage may be disabled. The in-memory position still works across routes.
  }
}

function bookmark(staffId: string) {
  let saved = memory;
  try {
    // A failed write can leave an older visit readable in storage.
    saved ??= JSON.parse(sessionStorage.getItem(key) ?? "null");
  } catch {
    // An unreadable bookmark should never prevent opening the event.
  }
  return saved?.staffId === staffId ? saved : undefined;
}

export function openedFromEvents(staffId: string, id: string) {
  const navigation = browserNavigation();
  // Older browsers can only vouch for a handoff in this document. A
  // sessionStorage bookmark alone must never authorize a history traversal.
  if (!navigation) return memory?.staffId === staffId && memory.id === id;
  const saved = bookmark(staffId);
  if (saved?.id !== id || !saved.browserKey || !navigation.currentEntry) return false;
  const previous = navigation.entries()[navigation.currentEntry.index - 1];
  if (previous?.key !== saved.browserKey || !previous.url) return false;
  return new URL(previous.url).pathname === "/crm/events";
}

export function takeTimelinePosition(staffId: string) {
  const saved = bookmark(staffId);
  if (!saved || saved.entry !== history.state?.key) return;
  memory = undefined;
  try {
    sessionStorage.removeItem(key);
  } catch {
    // In-memory navigation also works when browser storage is disabled.
  }
  return saved;
}
