import { expect, it } from "vitest";
import { parseStay } from "./contracts";
import { requestedStays, stayDraft, stayInput, stayLabel, stayWhen } from "./stays";

const sameDay = { arrival_date: "2028-02-29", departure_date: "2028-02-29" };
it.each([
  { ...sameDay, arrival_time: "18:30", departure_time: "18:31" },
  { ...sameDay, arrival_time: "18:30" },
  { ...sameDay, departure_time: "09:00" },
  { ...sameDay, departure_date: "2028-03-01", arrival_time: "23:30", departure_time: "00:15" },
  { arrival_time: "23:30", departure_time: "00:15" },
  { guest_count: 0 },
])("accepts a partial or ordered stay %o", (value) => {
  expect(parseStay(value)).toMatchObject(value);
});
it.each([
  {},
  { notes: "  " },
  { guest_count: -1 },
  { guest_count: 1.5 },
  { guest_count: "2" },
  { property: "House", function_id: crypto.randomUUID() },
  { arrival_date: "2027-02-29" },
  { departure_time: "24:00" },
  { ...sameDay, departure_date: "2028-02-28" },
  { ...sameDay, arrival_time: "09:00:00", departure_time: "09:00" },
  { ...sameDay, arrival_time: "09:00", departure_time: "08:00" },
  { ...sameDay, arrival_time: {}, departure_time: "08:00" },
])("rejects invalid stay %o", (value) => {
  expect(() => parseStay(value)).toThrow("invalid_input");
});

it("round trips India-local values and keeps row IDs out of the payload", () => {
  const row = stayDraft({ property: " Blue House ", arrival_time: "00:00:00", guest_count: 0 });
  expect(stayInput(row)).toEqual({
    property: "Blue House",
    guest_count: 0,
    arrival_time: "00:00",
    arrival_date: null,
    departure_date: null,
    departure_time: null,
    notes: null,
  });
  expect(stayLabel(row)).toBe("Blue House · 0 guests");
  expect(stayWhen("2027-01-01", row.arrival_time)).toBe("1 Jan 2027 · 12:00 am");
  expect(stayWhen("", "12:15")).toBe("12:15 pm");
  expect(stayInput(stayDraft())).toBeNull();
  expect(() => stayInput({ ...row, guest_count: "1e2" })).toThrow("invalid_input");
});
it("retains inactive stays but never lists them as requests", () => {
  const rows = [stayDraft({ property: "Glass House" })];
  for (const answer of [null, "no", "unsure"] as const) expect(requestedStays(answer, rows)).toEqual([]);
  expect(requestedStays("yes", rows).map(stayLabel)).toEqual(["Glass House · Guests pending"]);
});
