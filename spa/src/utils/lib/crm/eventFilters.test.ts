import { expect, it } from "vitest";
import {
  filterEvents,
  filterStages,
  noFilters,
  selectionCount,
  type EventFilters,
  type FilterEvent,
} from "./eventFilters";

const events = [
  { id: "new", owner_staff_id: "a", stage: "new_inquiry", visit: { completed: 0, scheduled: false } },
  { id: "both", owner_staff_id: "b", stage: "quote_sent", visit: { completed: 2, scheduled: true } },
  { id: "planned", owner_staff_id: "a", stage: "lost", visit: { completed: 0, scheduled: true } },
  { id: "past", owner_staff_id: "a", stage: "quote_sent", visit: { completed: 1, scheduled: false } },
  { id: "other", owner_staff_id: "c", stage: "quote_sent", visit: { completed: 3, scheduled: false } },
  { id: "unknown", owner_staff_id: "b", stage: "converted", visit: null },
] satisfies (FilterEvent & { id: string })[];

function ids(selection: Partial<EventFilters>) {
  return filterEvents(events, { ...noFilters, ...selection }).matches.map((event) => event.id);
}

it("keeps unrestricted stages, original order and each row's details", () => {
  expect(filterStages).toEqual(["new_inquiry", "quote_sent", "lost"]);
  expect(filterEvents(events, noFilters)).toEqual({ matches: events, unavailable: 0 });
  expect(ids({ stage: ["new_inquiry", "lost"] })).toEqual(["new", "planned"]);
});

it("matches any selected value in each group and requires all groups", () => {
  const selection: EventFilters = { staff: ["a", "b"], stage: ["quote_sent", "lost"], visit: ["visited"] };
  expect(selectionCount(selection)).toBe(5);
  expect(ids(selection)).toEqual(["both", "past"]);
  expect(ids({ ...selection, visit: ["scheduled", "visited"] })).toEqual(["both", "planned", "past"]);
  expect(ids({ ...selection, staff: ["b"], stage: ["lost"] })).toEqual([]);
});

it("never treats an appointment as a completion or counts a return visit twice", () => {
  expect(ids({ visit: ["not_visited"] })).toEqual(["new", "planned"]);
  expect(ids({ visit: ["scheduled"] })).toEqual(["both", "planned"]);
  expect(ids({ visit: ["visited"] })).toEqual(["both", "past", "other"]);
  expect(ids({ visit: ["scheduled", "visited"] })).toEqual(["both", "planned", "past", "other"]);
});

it("reports missing facts only for otherwise eligible search hits", () => {
  const selection: EventFilters = { ...noFilters, visit: ["not_visited"] };
  const hits = events.slice(-2);
  expect(filterEvents(hits, selection)).toEqual({ matches: [], unavailable: 1 });
  expect(filterEvents(hits, { ...selection, staff: ["a"] }).unavailable).toBe(0);
  expect(filterEvents(hits, { ...selection, stage: ["quote_sent"] }).unavailable).toBe(0);
});
