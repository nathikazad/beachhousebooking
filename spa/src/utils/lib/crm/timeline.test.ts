import { expect, it } from "vitest";
import { describeFunctions, groupEvents, type TimelineEvent } from "./timeline";

const event = (id: string, ...dates: (string | null)[]): TimelineEvent => ({
  id,
  stage: "new_inquiry",
  owner_staff_id: "owner",
  owner: { display_name: "Rep" },
  contacts: [{ person: { full_name: "Customer" } }],
  functions: dates.map((event_date, i) => ({ position: i + 1, name: i ? "Wedding" : "Haldi", event_date })),
  estimatePaise: null,
  visit: null,
  ownerPhotoUrl: null,
});

it("groups once by the earliest known day, including weddings already underway", () => {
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
    ["2026-12", ["w"]],
    ["2027-01", ["early", "jan"]],
    ["2027-02", ["a", "b"]],
    ["pending", ["pending"]],
    ["past-2026-12", ["past"]],
  ]);
  expect(groups[0].rows[0]).toMatchObject({
    name: "Wedding",
    count: 3,
    first: "2026-12-31",
    last: "2027-01-02",
    partial: true,
  });
  expect(events[4].functions[0].event_date).toBe("2027-01-02");
  expect(groupEvents([], "2027-01-01")).toEqual([]);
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
