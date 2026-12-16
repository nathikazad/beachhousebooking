import { expect, it } from "vitest";
import { searchEvents } from "./eventSearch";

const events = [
  { id: "one", date: "2027-01-15", name: "Wedding" },
  { id: "two", date: "2027-03-03", name: "Reception" },
  { id: "three", date: null, name: "Visit" },
];
const bride = { full_name: "Priya Raman", phone_e164: "+919123456780" };
const relative = { full_name: "விஜய் Kumar", phone_e164: bride.phone_e164 };
const contacts = [
  { id: "b", event_id: "two", is_primary: true, person: relative },
  { id: "a", event_id: "one", is_primary: true, person: bride },
  { id: "c", event_id: "one", is_primary: false, person: relative },
  {
    id: "d",
    event_id: "three",
    is_primary: true,
    person: { full_name: "Alice", phone_e164: "+14155550123" },
  },
];
const find = (query: string) => searchEvents(events, contacts, query);

it.each([
  "9123456780",
  "+91 (91234) 56-780",
  "919123456780",
  "0091 91234.56780",
  "09123456780",
  "34 56",
  "91",
])("finds one row per inquiry for shared phone %s in timeline order", (query) => {
  const result = find(query);
  expect(result.events).toEqual(events.slice(0, 2));
  expect(result.matchedNames.get("one")).toEqual(["விஜய் Kumar"]);
  expect(result.matchedNames.get("two")).toEqual([]);
});
it("matches name fragments on one person, including a secondary contact on another event", () => {
  expect(find("  விஜய்   uMa ").events).toEqual(events.slice(0, 2));
  expect(find("iyA   RAM").events).toEqual([events[0]]);
  expect(find("Priya Kumar").events).toEqual([]);
  expect(find("123 Priya").events).toEqual([]);
});
it("keeps undated inquiries and respects explicit international codes", () => {
  expect(find("+1 (415) 555-0123").events).toEqual([events[2]]);
  expect(find("+91 4155550123").events).toEqual([]);
  expect(find("1912").events).toEqual([]);
  expect(find("+91 912").events).toEqual(events.slice(0, 2));
});
it("clears on whitespace and treats punctuation literally", () => {
  expect(find("  ").events).toBe(events);
  for (const text of ["+", "()", "*", "\\", "[", "."]) expect(find(text).events).toEqual([]);
});

it("keeps leading zeros in local fragments and supports an unfinished country-prefixed number", () => {
  const linked = [{ ...contacts[0], person: { full_name: "Demo", phone_e164: "+919123450000" } }];
  for (const text of ["0000", "91 91234 5000", "00 91 91234 50000"]) {
    expect(searchEvents(events, linked, text).events).toEqual([events[1]]);
  }
});

const phones = ["+919876543210", "+918919876500", "+917000098765"].map((phone_e164, index) => ({
  ...contacts[index],
  event_id: events[index].id,
  person: { full_name: "Demo", phone_e164 },
}));
const byPhone = (query: string) => searchEvents(events, phones, query).events;

it.each([
  "+91 (0) 98765 43210",
  "+91 09876543210",
  "+91 (0) 98765",
  "0091 98765",
  "009198765",
  "+91 98765",
])("anchors international input %s to the start of the phone", (query) => {
  expect(byPhone(query)).toEqual([events[0]]);
});

it("keeps literal national matches alongside unfinished Indian prefixes", () => {
  expect(byPhone("91 98765")).toEqual(events.slice(0, 2));
  expect(byPhone("098765")).toEqual([events[0], events[2]]);
  expect(byPhone("91")).toEqual([events[1]]);
  expect(byPhone("0000")).toEqual([events[2]]);
  expect(byPhone("19876")).toEqual([events[1]]);
  expect(byPhone("98765")).toEqual(events);
  expect(byPhone("+44 98765")).toEqual([]);
  expect(byPhone("0044 98765")).toEqual([]);
});

it("separates calling codes from national fragments for overseas contacts too", () => {
  expect(find("4155").events).toEqual([events[2]]);
  expect(find("14155").events).toEqual([]);
  expect(find("14155550123").events).toEqual([events[2]]);
  expect(find("+1 4155").events).toEqual([events[2]]);
  expect(find("001 4155").events).toEqual([events[2]]);
  const uk = [{ ...contacts[0], person: { full_name: "Demo", phone_e164: "+447911123456" } }];
  expect(searchEvents(events, uk, "+44 (0) 7911 123456").events).toEqual([events[1]]);
});

it.each(["NFC", "NFD"])("matches %s names across Unicode forms and displays the original", (form) => {
  const full_name = "கொடி".normalize(form);
  const linked = [{ ...contacts[2], person: { ...bride, full_name } }];
  const result = searchEvents(events, linked, "கொடி".normalize(form === "NFC" ? "NFD" : "NFC"));
  expect(result.events).toEqual([events[0]]);
  expect(result.matchedNames.get("one")).toEqual([full_name]);
});
