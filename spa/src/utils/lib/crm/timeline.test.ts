import { expect, it } from "vitest";
import { indiaDate } from "./workspace";
import { describeFunctions, groupEvents, type TimelineEvent } from "./timeline";

const event = (id: string, ...dates: (string | null)[]): TimelineEvent => ({
  id,
  stage: "new_inquiry",
  owner_staff_id: "owner",
  owner: { display_name: "Rep" },
  contacts: [{ person: { full_name: "Customer" } }],
  functions: dates.map((value, i) => ({
    position: i + 1, name: i ? "Wedding" : "Haldi",
    event_date: value?.length === 7 ? null : value, event_month: value?.length === 7 ? value : null,
  })),
  estimatePaise: null,
  visit: null,
  ownerPhotoUrl: null,
});

it("groups once by the earliest upcoming day, including weddings already underway", () => {
  const events = [
    event("pending", null, null),
    event("past", "2026-12-30"),
    event("b", "2027-02-01"),
    event("a", "2027-02-01"),
    event("w", "2027-01-02", null, "2026-12-31"),
    event("jan", "2027-01-23"),
    event("early", "2027-01-15"),
  ];
  const groups = groupEvents(events, "2027-01-01");
  expect(groups.map((g) => [g.key, g.rows.map((r) => r.id)])).toEqual([
    ["2027-01", ["w", "early", "jan"]],
    ["2027-02", ["a", "b"]],
    ["pending", ["pending"]],
    ["past-2026-12", ["past"]],
  ]);
  expect(groups[0].rows[0]).toMatchObject({
    name: "Haldi",
    count: 3,
    first: "2027-01-02",
    last: "2027-01-02",
  });
  expect(events[4].functions[0].event_date).toBe("2027-01-02");
  expect(groupEvents([], "2027-01-01")).toEqual([]);
});

it("uses only days in the applicable month and orders tentative rows after every real day", () => {
  const rows = [
    event("tentative", "2027-02", "2027-03-01"),
    event("undecided", null),
    event("mixed", "2027-02-14", "2027-02", null),
    event("past", "2026-12"),
    event("last", "2027-02-28"),
    event("older", "2026-11-21"),
    event("current", "2027-02-02", "2027-02"),
    event("open", "2027-02-01", null),
  ];
  const groups = groupEvents(rows, "2027-02-14");
  expect(groups.map((g) => [g.key, g.rows.map((row) => row.id)])).toEqual([
    ["2027-02", ["mixed", "last", "current", "tentative"]],
    ["pending", ["open", "undecided"]],
    ["past-2026-12", ["past"]],
    ["past-2026-11", ["older"]],
  ]);
  expect(groups[0].rows.map((row) => row.first)).toEqual(["2027-02-14", "2027-02-28", null, null]);
  expect(groups[0].rows[0].functions).toBe(rows[2].functions);
  expect(describeFunctions(rows[2].functions)).toMatchObject({ first: null, last: null, count: 3 });
});

it("keeps a tentative month upcoming until India midnight at the year boundary", () => {
  const open = event("open", "2027-12");
  const next = event("next", "2027-12", "2028-02-29");
  const before = indiaDate(new Date("2027-12-31T18:29:59.999Z"));
  const after = indiaDate(new Date("2027-12-31T18:30:00Z"));
  expect(groupEvents([open, next], before).map((g) => g.key)).toEqual(["2027-12"]);
  expect(groupEvents([open, next], after).map((g) => g.key)).toEqual(["2028-02", "past-2027-12"]);
  expect(open.stage).toBe("new_inquiry");
});

it("uses the earliest scheduled name for non-weddings and recalculates the date range", () => {
  const morning = { position: 3, name: "Haldi", event_date: "2027-02-12", start_time: "08:30" };
  const night = { position: 1, name: "Sangeet", event_date: "2027-02-12", start_time: "19:00" };
  expect(describeFunctions([night, morning])).toMatchObject({ name: "Haldi", count: 2 });
  expect(describeFunctions([night, { ...morning, event_date: "2027-02-13" }])).toMatchObject({
    name: "Sangeet",
    first: "2027-02-12",
    last: "2027-02-13",
  });
});
