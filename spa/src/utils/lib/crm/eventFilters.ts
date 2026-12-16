import type { STAGES } from "./contracts";
import type { CrmRows } from "./database.types";

export type EventFilters = {
  staff: readonly string[];
  stage: readonly (typeof STAGES)[number][];
  visit: readonly ("not_visited" | "scheduled" | "visited")[];
};

export const noFilters: EventFilters = { staff: [], stage: [], visit: [] };

export function selectionCount(filters: EventFilters) {
  return filters.staff.length + filters.stage.length + filters.visit.length;
}

export type FilterEvent = Pick<CrmRows["crm_events"], "owner_staff_id" | "stage"> & {
  visit: { completed: number; scheduled: boolean } | null;
};

// Input is already one row per event, narrowed by search. Preserve its order and
// full row shape so the same selection serves both preview and month grouping.
export function filterEvents<T extends FilterEvent>(events: T[], filters: EventFilters) {
  const { staff, stage, visit } = filters;
  let unavailable = 0;
  const matches = events.filter((event) => {
    if (staff.length && !staff.includes(event.owner_staff_id)) return false;
    if (stage.length && !stage.some((value) => value === event.stage)) return false;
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
