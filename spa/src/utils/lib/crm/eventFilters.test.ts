import { expect, it } from "vitest";
import { STAGES } from "./contracts";
import { eventResults, filterEvents, noFilters, selectionCount, type EventFilters, type FilterEvent } from "./eventFilters";

const events = [
  { id: "new", owner_staff_id: "a", stage: "new_inquiry", visit: { completed: 0, scheduled: false } },
  { id: "both", owner_staff_id: "b", stage: "quote_sent", visit: { completed: 2, scheduled: true } },
  { id: "planned", owner_staff_id: "a", stage: "lost", visit: { completed: 0, scheduled: true } },
  { id: "past", owner_staff_id: "a", stage: "quote_sent", visit: { completed: 1, scheduled: false } },
  { id: "other", owner_staff_id: "c", stage: "quote_sent", visit: { completed: 3, scheduled: false } },
  { id: "unknown", owner_staff_id: "b", stage: "confirmed", visit: null },
].map((row) => ({
  ...row,
  functions: row.id === "both"
    ? [{ event_date: "2027-02-14" }, { event_month: "2027-02" }, {}]
    : row.id === "planned" ? [{ event_month: "2027-02" }] : [{}],
})) satisfies (FilterEvent & { id: string })[];

function ids(selection: Partial<EventFilters>) {
  return filterEvents(events, { ...noFilters, ...selection }).matches.map((event) => event.id);
}

it("keeps Confirmed in the daily list and only shows Lost when explicitly selected", () => {
  expect(ids({})).toEqual(["new", "both", "past", "other", "unknown"]);
  expect(selectionCount(noFilters)).toBe(0);
  expect(ids({ stage: ["lost"] })).toEqual(["planned"]);
  expect(filterEvents(events, { ...noFilters, stage: STAGES })).toEqual({ matches: events, unavailable: 0 });
  for (let mask = 1; mask < 2 ** STAGES.length; mask++) {
    const stage = STAGES.filter((_, index) => mask & (1 << index));
    const expected = events.filter((event) => stage.some((value) => value === event.stage));
    expect(ids({ stage })).toEqual(expected.map((event) => event.id));
  }
});

it("offers only the Lost results available under the other filters and respects explicit stages", () => {
  const filters: EventFilters = { ...noFilters, staff: ["a"], visit: ["scheduled"], date: ["month"] };
  const result = eventResults(events, filters, true);
  expect(result.matches).toEqual([]);
  expect(result.hidden).toBe(1);
  expect(result.lostOnly).toEqual({ ...filters, stage: ["lost"] });
  expect(filterEvents(events, result.lostOnly).matches).toEqual([events[2]]);
  expect(eventResults(events, filters, false).hidden).toBe(0);
  expect(eventResults(events, { ...filters, date: ["exact"] }, true).hidden).toBe(0);
  expect(eventResults(events, { ...filters, stage: ["new_inquiry"] }, true).hidden).toBe(0);
  expect(eventResults([events[2]], noFilters, false).hidden).toBe(1);
});

it("matches any date on any function once and retains siblings for the event", () => {
  expect(ids({ date: ["exact"] })).toEqual(["both"]);
  expect(ids({ date: ["month"] })).toEqual(["both"]);
  expect(ids({ date: ["undecided"] })).toEqual(["new", "both", "past", "other", "unknown"]);
  expect(ids({ date: ["month", "exact"] })).toEqual(["both"]);
  expect(ids({ date: ["month", "exact"], stage: STAGES })).toEqual(["both", "planned"]);
  const scheduled = { ...noFilters, date: ["month"], staff: ["a"], visit: ["scheduled"] } satisfies EventFilters;
  expect(ids(scheduled)).toEqual([]);
  expect(ids({ ...scheduled, stage: ["lost"] })).toEqual(["planned"]);
  const selected = filterEvents(events, { ...noFilters, date: ["month"], stage: ["quote_sent"], visit: ["visited"] });
  expect(selected).toEqual({ matches: [events[1]], unavailable: 0 });
  expect(selected.matches[0].functions).toHaveLength(3);
  expect(filterEvents(events, { ...noFilters, date: ["exact"], visit: ["scheduled"] }).unavailable).toBe(0);
});

it("matches any selected value in each group and requires all groups", () => {
  const selection: EventFilters = { ...noFilters, staff: ["a", "b"], stage: ["quote_sent", "lost"], visit: ["visited"] };
  expect(selectionCount(selection)).toBe(5);
  expect(ids(selection)).toEqual(["both", "past"]);
  expect(ids({ ...selection, visit: ["scheduled", "visited"] })).toEqual(["both", "planned", "past"]);
  expect(ids({ ...selection, staff: ["b"], stage: ["lost"] })).toEqual([]);
});

it("never treats an appointment as a completion or counts a return visit twice", () => {
  expect(ids({ visit: ["not_visited"] })).toEqual(["new"]);
  expect(ids({ visit: ["scheduled"] })).toEqual(["both"]);
  expect(ids({ visit: ["visited"] })).toEqual(["both", "past", "other"]);
  expect(ids({ visit: ["scheduled", "visited"] })).toEqual(["both", "past", "other"]);
  expect(ids({ stage: STAGES, visit: ["scheduled", "visited"] })).toEqual(["both", "planned", "past", "other"]);
});

it("reports missing facts only for otherwise eligible search hits", () => {
  const selection: EventFilters = { ...noFilters, visit: ["not_visited"] };
  const hits = events.slice(-2);
  expect(filterEvents(hits, selection)).toEqual({ matches: [], unavailable: 1 });
  expect(filterEvents(hits, { ...selection, staff: ["a"] }).unavailable).toBe(0);
  expect(filterEvents(hits, { ...selection, stage: ["quote_sent"] }).unavailable).toBe(0);
  const lost = [{ ...events[2], visit: null }];
  expect(filterEvents(lost, selection).unavailable).toBe(0);
  expect(filterEvents(lost, { ...selection, stage: ["lost"] }).unavailable).toBe(1);
});

it("includes both automatic stages in daily results and distinguishes an explicit all-stage filter", () => {
  const rows = STAGES.map(stage => ({ ...events[0], stage }));
  expect(filterEvents(rows, noFilters).matches.map(row => row.stage)).toEqual([
    "new_inquiry", "quote_sent", "pre_confirmed", "confirmed",
  ]);
  expect(filterEvents(rows, { ...noFilters, stage: STAGES }).matches).toEqual(rows);
});
