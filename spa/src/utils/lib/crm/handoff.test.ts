import { expect, it } from "vitest";
import { handoffFunctions, handoffSummary } from "./handoff";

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
  name: "Family\nreception",
  event_date: "2027-02-12",
  start_time: "18:30:00",
  end_time: null,
  guest_count: 0,
  notes: "Private",
  choices: { venues: ["Blue House", "Glass House"], service_notes: "Private" },
};
const items = [
  { ...reception, id: "later", event_date: null, start_time: null, guest_count: null, choices: null },
  reception,
  { ...reception, id: "morning", start_time: "00:00:00", end_time: "12:00:00" },
];

it("copies only the primary customer and eligible selection in record order, preserving zero", () => {
  const rows = handoffFunctions(items, ["morning"]);
  expect(handoffSummary(contacts, rows, ["later", "morning", "evening", "foreign"], "₹0")).toBe(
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

it("ignores stale or covered IDs and never substitutes a secondary contact or a price", () => {
  const rows = handoffFunctions(items, ["later"]);
  expect(handoffSummary(contacts, rows, ["later", "deleted"], null)).toBeNull();
  const text = handoffSummary(contacts.slice(0, 1), rows, ["morning"], null);
  expect(text).toContain("Customer: Unknown\nPhone: Unknown");
  expect(text).toContain("Start: 00:00 IST · End: 12:00 IST");
  expect(text).toContain("Agreed quote for selected functions: Unknown");
  expect(text).not.toContain("18:30");
});
