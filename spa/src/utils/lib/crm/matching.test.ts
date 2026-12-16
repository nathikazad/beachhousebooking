import { describe, expect, it } from "vitest";
import { matchContacts, Matches, parseMatch, resolvePeople } from "./matching";

const a = { key: "relative", full_name: "Meera", phone: "09876543210" };
const b = { key: "planner", full_name: "Nisha", phone: "+91 98765 43210" };
const contacts = matchContacts([a, b]);
const person = { id: crypto.randomUUID(), name: "Nisha", phone: "+919876543210" };
const matches: Matches = { snapshot: "b".repeat(64), people: [person], events: [] };
const reuse = { key: b.key, kind: "existing", personId: person.id } as const;
const distinct = { key: a.key, kind: "new" } as const;

describe("inquiry matching", () => {
  it("normalizes every number without collapsing relatives", () => {
    expect(contacts.map((c) => c.phone)).toEqual([person.phone, person.phone]);
    expect(resolvePeople(contacts, matches, [reuse])).toBeNull();
    expect(resolvePeople(contacts, matches, [reuse, distinct])).toEqual([distinct, reuse]);
    expect(resolvePeople(contacts, matches, [reuse, { ...reuse, key: a.key }])).toBeNull();
  });
  it("requires exactly one submitted choice per key, even on unmatched numbers", () => {
    const empty = { ...matches, people: [] };
    expect(resolvePeople(contacts, empty, [distinct], "submitted")).toBeNull();
    expect(resolvePeople(contacts, empty, [distinct, distinct], "submitted")).toBeNull();
    expect(resolvePeople(contacts, empty, [distinct, { ...distinct, key: "wrong" }], "submitted")).toBeNull();
    expect(resolvePeople(contacts, empty, [{ ...distinct, key: b.key }, distinct], "submitted")).toEqual([
      distinct,
      { ...distinct, key: b.key },
    ]);
  });
  it("rejects invalid additional contacts or duplicate keys", () => {
    for (const extra of [a, { ...b, phone: "123" }, { key: "c", existing_person_id: person.id }])
      expect(() => matchContacts([a, extra])).toThrow();
  });
  it("does not transfer a person to a corrected number", () => {
    const next = matchContacts([a, { ...b, phone: "9123456789" }]);
    expect(resolvePeople(next, matches, [distinct, reuse])).toBeNull();
    expect(resolvePeople(next, matches, [distinct])).toEqual([distinct, { key: b.key, kind: "new" }]);
  });
  it("allows the same planner for a new celebration but rejects conflicting commands", () => {
    const decision = { snapshot: matches.snapshot, people: [reuse], event: { kind: "create" } };
    expect(parseMatch(decision)).toEqual(decision);
    for (const invalid of [
      null,
      {},
      { ...decision, actor: person.id },
      { ...decision, people: [{ ...distinct, personId: person.id }] },
      { ...decision, event: { kind: "update", eventId: person.id } },
      { ...decision, event: { kind: "create", eventId: person.id } },
    ])
      expect(() => parseMatch(invalid)).toThrow();
  });
});
