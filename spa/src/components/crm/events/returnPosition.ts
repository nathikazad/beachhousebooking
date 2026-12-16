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
let memory: (Position & { entry: string }) | undefined;

export function rememberPosition(position: Position, entry = history.state?.key) {
  memory = { ...position, entry };
  try {
    sessionStorage.setItem(key, JSON.stringify(memory));
  } catch {
    // Storage may be disabled. The in-memory position still works across routes.
  }
}

function bookmark(staffId: string) {
  let saved = memory;
  try {
    saved = JSON.parse(sessionStorage.getItem(key) ?? "null") ?? memory;
  } catch {
    // An unreadable bookmark should never prevent opening the event.
  }
  return saved?.staffId === staffId ? saved : undefined;
}

export function openedFromEvents(staffId: string, id: string) {
  return bookmark(staffId)?.id === id;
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
