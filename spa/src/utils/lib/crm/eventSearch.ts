import { parsePhoneNumberFromString } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/metadata.max.json";
import type { CrmRows } from "./database.types";
import { mobile } from "./intake";

export type SearchContact = Pick<CrmRows["crm_event_contacts"], "id" | "event_id" | "is_primary"> & {
  person: Pick<CrmRows["crm_people"], "full_name" | "phone_e164">;
};

function nationalNumber(phone: string) {
  if (phone.startsWith("+91")) return phone.slice(3);
  return parsePhoneNumberFromString(phone, metadata)?.nationalNumber ?? "";
}

function dialingPrefix(digits: string, plus: boolean) {
  if (plus || /^00[1-9]/.test(digits)) {
    const international = plus ? digits : digits.slice(2);
    return "+" + international.replace(/^910(?=[6-9])/, "91");
  }
  const indian = digits.match(/^(?:91|0)([6-9]\d*)$/);
  return indian ? "+91" + indian[1] : null;
}

function phoneMatcher(query: string, digits: string) {
  const complete = mobile(query);
  if (complete) return ({ person }: SearchContact) => person.phone_e164 === complete;

  // Without a plus, unfinished dialing prefixes can also be literal local digits.
  const plus = query.includes("+");
  const prefix = dialingPrefix(digits, plus);
  return ({ person }: SearchContact) => {
    const phone = person.phone_e164;
    if (prefix && phone.startsWith(prefix)) return true;
    return !plus && (phone === "+" + digits || nationalNumber(phone).includes(digits));
  };
}

function contactMatcher(query: string) {
  const digits = query.replace(/\D/g, "");
  if (digits && /^[+\d\s().,\-/–—]+$/.test(query)) {
    return phoneMatcher(query, digits);
  }
  const parts = query.normalize().toLowerCase().split(/\s+/);
  return ({ person }: SearchContact) => {
    const name = person.full_name.normalize().toLowerCase();
    return parts.every((part) => name.includes(part));
  };
}

export function searchEvents<T extends { id: string }>(
  events: T[],
  contacts: SearchContact[],
  query: string,
) {
  const matchedNames = new Map<string, string[]>();
  const text = query.trim();
  if (!text) return { events, matchedNames };

  const matches = contactMatcher(text);
  for (const contact of contacts) {
    if (!matches(contact)) continue;
    // The row already shows the primary customer. Explain matches on other people.
    const names = matchedNames.get(contact.event_id) ?? [];
    if (!contact.is_primary) names.push(contact.person.full_name);
    matchedNames.set(contact.event_id, names);
  }
  return { events: events.filter((event) => matchedNames.has(event.id)), matchedNames };
}
