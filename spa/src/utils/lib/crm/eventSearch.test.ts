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
