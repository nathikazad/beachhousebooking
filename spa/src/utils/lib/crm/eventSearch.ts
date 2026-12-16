import type { CrmRows } from "./database.types";

export type SearchContact = Pick<CrmRows["crm_event_contacts"], "id" | "event_id" | "is_primary"> & {
  person: Pick<CrmRows["crm_people"], "full_name" | "phone_e164">;
};

// Unlike intake, search accepts fragments. Never infer identity from a phone match.
function contactMatcher(query: string) {
  const digits = query.replace(/\D/g, "");
  if (digits && /^[+\d\s().,\-/–—]+$/.test(query)) {
    // Short strings like 0000 can be the last digits of a local number.
    if (query.includes("+") || (digits.startsWith("00") && digits.length > 10)) {
      const prefix = query.includes("+") ? digits : digits.slice(2);
      return ({ person }: SearchContact) => person.phone_e164.startsWith("+" + prefix);
    }

    // Keep short fragments (including 91) inside the national number for Indian contacts.
    const local = /^0\d{10}$/.test(digits) ? digits.slice(1) : digits;
    return ({ person }: SearchContact) => {
      const phone = person.phone_e164;
      if (!phone.startsWith("+91")) return phone.slice(1).includes(digits);
      return digits.length > 10 && digits.startsWith("91")
        ? phone.startsWith("+" + digits)
        : phone.slice(3).includes(local);
    };
  }
  const parts = query.toLowerCase().split(/\s+/);
  return ({ person }: SearchContact) => {
    const name = person.full_name.toLowerCase();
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
