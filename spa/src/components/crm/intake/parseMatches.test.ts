import { canUpdate } from "../../../utils/lib/crm/matching";
import { expect, it } from "vitest";
import { parseMatches } from "./parseMatches";

const contact = { key: "primary", full_name: "Maya", phone: "+919876543210" };
const person = { id: crypto.randomUUID(), name: "Maya", phone: contact.phone };
const link = { id: person.id, relationship: null };
const fn = { name: "Wedding", date: "2028-02-29", venues: [] };
const event = {
  id: crypto.randomUUID(),
  revision: 1,
  quote_state: "empty",
  primary: person.name,
  owner: "Tejas",
  stage: "quote_sent",
  people: [link],
  functions: [fn],
};
const lookup = { snapshot: "a".repeat(64), people: [person], events: [event] };

it("accepts a real leap day and an unknown venue list represented by an empty array", () => {
  expect(parseMatches(lookup, [contact])).toEqual(lookup);
});

it.each([
  ["missing snapshot", { snapshot: undefined }],
  ["short snapshot", { snapshot: "abc" }],
  ["invalid digest", { snapshot: "g".repeat(64) }],
  ["unrequested number", { people: [{ ...person, phone: "+919123456789" }] }],
  ["duplicate person", { people: [person, person] }],
  ["duplicate event", { events: [event, event] }],
  ["unresolved person", { people: [] }],
  ["repeated link", { events: [{ ...event, people: [link, link] }] }],
  ["missing link", { events: [{ ...event, people: [] }] }],
  ["missing functions", { events: [{ ...event, functions: [] }] }],
  ["missing quote state", { events: [{ ...event, quote_state: undefined }] }],
  ["unknown quote state", { events: [{ ...event, quote_state: "selected" }] }],
  ["bad revision", { events: [{ ...event, revision: "1" }] }],
  ["bad event ID", { events: [{ ...event, id: "" }] }],
  ["invalid confirmation", { events: [{ ...event, fully_confirmed: "false" }] }],
  ["unknown stage", { events: [{ ...event, stage: "open" }] }],
  ["bad owner", { events: [{ ...event, owner: {} }] }],
  ["bad primary", { events: [{ ...event, primary: " " }] }],
] as const)("rejects a lookup with %s", (_, patch) => {
  expect(() => parseMatches({ ...lookup, ...patch }, [contact])).toThrow();
});

it.each([
  ["missing venues", { venues: undefined }],
  ["non-text venue", { venues: [42] }],
  ["impossible date", { date: "2027-02-29" }],
  ["invalid date", { date: "tomorrow" }],
  ["timestamp", { date: "2027-02-01T00:00:00Z" }],
  ["missing date", { date: undefined }],
] as const)("rejects a function with %s", (_, patch) => {
  const events = [{ ...event, functions: [{ ...fn, ...patch }] }];
  expect(() => parseMatches({ ...lookup, events }, [contact])).toThrow();
});

it.each([
  ["pre_confirmed", false, true],
  ["confirmed", false, true],
  ["confirmed", true, false],
] as const)("checks %s, full=%s for a matched inquiry", (stage, fully_confirmed, allowed) => {
  const events = [{ ...event, stage, fully_confirmed }];
  expect(canUpdate(parseMatches({ ...lookup, events }, [contact]).events[0])).toBe(allowed);
});
