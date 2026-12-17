import { expect, it } from "vitest";
import type { EventRecord } from "./reads";
import { functionChoices } from "./functionChoices";
import { handoffFunctions, handoffSelection, handoffSummary } from "./handoff";

const person = {
  id: "person-id",
  created_by: "staff",
  created_at: "",
  full_name: "Meera\n   Iyer",
  phone_e164: "+919876543210",
};
const contacts = [
  { is_primary: false, person: { ...person, full_name: "Planner", phone_e164: "+919876543211" } },
  { is_primary: true, person, responsibilities: "Private" },
];
const reception = {
  id: "evening",
  event_id: "event",
  position: 1,
  name: "Family\nreception",
  event_date: "2027-02-12",
  start_time: "18:30:00",
  end_time: null,
  guest_count: 0,
  notes: "Private",
  stays: [
    {
      function_id: "evening",
      position: 1,
      property: "Private lodge",
      guest_count: 12,
      notes: "Private rooms",
      arrival_date: null,
      arrival_time: null,
      departure_date: null,
      departure_time: null,
    },
  ],
  choices: {
    ...functionChoices(),
    function_id: "evening",
    venues: ["Blue House", "Glass House"],
    service_notes: "Private",
  },
};
const items = [
  {
    ...reception,
    id: "later",
    position: 2,
    event_date: null,
    start_time: null,
    guest_count: null,
    choices: null,
  },
  reception,
  { ...reception, id: "morning", position: 3, choices: null, start_time: "00:00:00", end_time: "12:00:00" },
];

function covered(id: string) {
  return { covered: [id], links: [{ current: [id], booking: { status: "confirmed" } }] };
}

it("copies only the primary customer and eligible selection in record order, preserving zero", () => {
  const rows = handoffFunctions(items, covered("morning"));
  const selection = handoffSelection(contacts, rows, ["later", "morning", "evening", "foreign"]);
  expect(handoffSummary(selection, 0)).toBe(
    `Customer: Meera Iyer
Phone: +919876543210

2. Family reception
Date: 2027-02-12
Start: 18:30 IST · End: Unknown
Venues: Blue House, Glass House
Guests: 0

3. Family reception
Date: Unknown
Start: Unknown · End: Unknown
Venues: Unknown
Guests: Unknown

Agreed quote for selected functions: ₹0`,
  );
});

it("uses current mappings by ID even when names repeat and a link is partially retired", () => {
  const links = [{
    current: ["morning", "evening"],
    functions: ["morning", "evening", "later"],
    booking: { id: "4", status: "confirmed", name: "Private", phone: "Private", periods: [] },
  }];
  const rows = handoffFunctions(items, { covered: ["morning"], links });
  expect(rows.map(({ id, state }) => [id, state])).toEqual([
    ["morning", "covered"],
    ["evening", "review"],
    ["later", "unlinked"],
  ]);
  const blocked = handoffSelection(contacts, rows, ["morning", "evening"]);
  expect(handoffSummary(blocked, null)).toBeNull();
  const selection = handoffSelection(contacts, rows, ["evening", "morning", "later"]);
  expect(selection.selected.map((row) => row.id)).toEqual(["later"]);
  expect(handoffSummary(selection, null)).not.toMatch(/Private|confirmed|review|18:30|00:00/);
});

it("ignores stale or covered IDs and never substitutes a secondary contact or a price", () => {
  const rows = handoffFunctions(items, covered("later"));
  expect(handoffSummary(handoffSelection(contacts, rows, ["later", "deleted"]), null)).toBeNull();
  const text = handoffSummary(handoffSelection(contacts.slice(0, 1), rows, ["morning"]), null);
  expect(text).toContain("Customer: Unknown\nPhone: Unknown");
  expect(text).toContain("Start: 00:00 IST · End: 12:00 IST");
  expect(text).toContain("Agreed quote for selected functions: Unknown");
  expect(text).not.toContain("18:30");
});

it("handles a saved row without choices and asks for the end date instead of guessing it", () => {
  const row: EventRecord["functions"][number] = {
    choices: null,
    stays: [],
    id: "late",
    event_id: "event",
    position: 1,
    name: "Dinner",
    event_date: "2027-02-12",
    start_time: "21:30:00",
    end_time: "01:00:00",
    guest_count: null,
    notes: "Private",
  };
  const rows = handoffFunctions([row], { covered: [], links: [] });
  const selection = handoffSelection(contacts, rows, [row.id]);
  const text = handoffSummary(selection, null);
  expect(text).toContain("Start: 21:30 IST · End: 01:00 IST\nEnd date: Confirm with the customer");
  expect(text).toContain("Venues: Unknown");
  expect(text).not.toMatch(/2027-02-13|Private/);
});
