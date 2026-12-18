import { functionDate, type DateFields, type FunctionDate } from "./functionDate";
import type { STAGES } from "./contracts";
import type { TimelineEvent } from "./timeline";

export type EventFilters = {
  staff: readonly string[];
  stage: readonly (typeof STAGES)[number][];
  date: readonly FunctionDate["kind"][];
  visit: readonly ("not_visited" | "scheduled" | "visited")[];
};

export const noFilters: EventFilters = { staff: [], stage: [], visit: [], date: [] };

// An empty selection is the daily list. Explicitly selecting every stage
// also includes Lost, so it must stay distinct from clearing the group.
export const dailyStages = ["new_inquiry", "quote_sent", "converted"] as const satisfies EventFilters["stage"];

export function selectionCount(filters: EventFilters) {
  return filters.staff.length + filters.stage.length + filters.visit.length + filters.date.length;
}

export type FilterEvent = Pick<TimelineEvent, "owner_staff_id" | "stage" | "visit"> & {
  functions: readonly DateFields[];
};

// Input is already one row per event, narrowed by search. Preserve its order and
// full row shape so the same selection serves both preview and month grouping.
export function filterEvents<T extends FilterEvent>(events: T[], filters: EventFilters) {
  const { staff, stage, visit, date } = filters;
  const selectedStages = stage.length ? stage : dailyStages;
  let unavailable = 0;
  const matches = events.filter((event) => {
    if (staff.length && !staff.includes(event.owner_staff_id)) return false;
    if (!selectedStages.some((value) => value === event.stage)) return false;
    if (date.length && !event.functions.some((fn) => date.includes(functionDate(fn).kind))) return false;
    if (!visit.length) return true;

    const facts = event.visit;
    if (!facts) {
      unavailable++;
      return false;
    }
    // Booking a visit is independent of how often the customer has visited.
    return (
      (visit.includes("scheduled") && facts.scheduled) ||
      (visit.includes("visited") && facts.completed > 0) ||
      (visit.includes("not_visited") && facts.completed === 0)
    );
  });
  return { matches, unavailable };
}

// The shortcut must show exactly the inquiries it counts. Reuse the same
// authorized search hits and change only the stage, keeping every other filter.
export function eventResults<T extends FilterEvent>(events: T[], filters: EventFilters, searching: boolean) {
  const visible = filterEvents(events, filters);
  const emptyDailyList = !selectionCount(filters) && !visible.matches.length;
  const offerLost = !filters.stage.length && (searching || emptyDailyList);
  const lostOnly: EventFilters = { ...filters, stage: ["lost"] };
  const hidden = offerLost ? filterEvents(events, lostOnly).matches.length : 0;
  return { ...visible, hidden, lostOnly };
}
