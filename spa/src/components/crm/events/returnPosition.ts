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
type TodayPosition = {
  staffId: string;
  eventId: string;
  appointmentId: string;
  offset: number;
};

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

// The two lists have different anchors but must agree on when Back is safe.
function listReturn<T extends { staffId: string }>(key: string, path: string) {
  let memory: (T & TimelineEntry) | undefined;

  function remember(position: T, entry = timelineEntry()) {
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

  function preceding(staffId: string) {
    const navigation = browserNavigation();
    // A stored bookmark alone must never authorize a history traversal.
    if (!navigation) return memory?.staffId === staffId ? memory : undefined;
    const saved = bookmark(staffId);
    if (!saved?.browserKey || !navigation.currentEntry) return;
    const previous = navigation.entries()[navigation.currentEntry.index - 1];
    if (previous?.key !== saved.browserKey || !previous.url) return;
    if (new URL(previous.url).pathname === path) return saved;
  }

  function take(staffId: string) {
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

  return { remember, preceding, take };
}

const events = listReturn<Position>("crm-events-position", "/crm/events");
export const rememberPosition = events.remember;
export const takeTimelinePosition = events.take;
export function openedFromEvents(staffId: string, id: string) {
  return events.preceding(staffId)?.id === id;
}

const today = listReturn<TodayPosition>("crm-today-position", "/crm");
export const rememberTodayVisit = today.remember;
export const takeTodayVisit = today.take;
export function openedFromToday(staffId: string, eventId: string, appointmentId: string) {
  const position = today.preceding(staffId);
  return position?.eventId === eventId && position.appointmentId === appointmentId;
}
