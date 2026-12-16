import { formatRupees } from "./pricing";
import { orderFunctions } from "./functions";
import type { EventRecord } from "./reads";

type HandoffFunction = EventRecord["functions"][number] & {
  choices?: { venues: readonly string[] } | null;
};

const singleLine = (value?: string) => value?.replace(/\s+/g, " ").trim() || "Unknown";

export function handoffFunctions(items: readonly HandoffFunction[], coveredFunctionIds: readonly string[]) {
  return orderFunctions(items).map((item, index) => ({
    ...item,
    number: index + 1,
    covered: coveredFunctionIds.includes(item.id),
  }));
}

export function handoffSelection(
  contacts: readonly Pick<EventRecord["contacts"][number], "is_primary" | "person">[],
  rows: ReturnType<typeof handoffFunctions>,
  ids: readonly string[],
) {
  const customer = contacts.find((contact) => contact.is_primary)?.person;
  const selected = rows.filter((row) => !row.covered && ids.includes(row.id));
  // An unrelated edit may renumber the cards without changing the agreement.
  const details = [...selected]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(({ id, name, event_date, start_time, end_time, guest_count, choices }) => [
      id,
      name,
      event_date,
      start_time,
      end_time,
      guest_count,
      choices?.venues ?? [],
    ]);
  const key = JSON.stringify([customer?.id, customer?.full_name, customer?.phone_e164, details]);
  return { customer, selected, key };
}

// Copy only the selected dates and primary contact. An estimate, budget or
// historical offer says nothing about agreement for this particular subset.
export function handoffSummary(
  { customer, selected }: ReturnType<typeof handoffSelection>,
  agreedPaise: number | null,
) {
  if (!selected.length) return null;
  return [
    "Customer: " + singleLine(customer?.full_name),
    "Phone: " + singleLine(customer?.phone_e164),
    ...selected.flatMap((item) => [
      "",
      item.number + ". " + singleLine(item.name),
      "Date: " + (item.event_date ?? "Unknown"),
      "Start: " + time(item.start_time) + " · End: " + time(item.end_time),
      ...(item.start_time && item.end_time && item.end_time < item.start_time
        ? ["End date: Confirm with the customer"]
        : []),
      "Venues: " + (item.choices?.venues.map(singleLine).join(", ") || "Unknown"),
      "Guests: " + (item.guest_count ?? "Unknown"),
    ]),
    "",
    "Agreed quote for selected functions: " + (agreedPaise === null ? "Unknown" : formatRupees(agreedPaise)),
  ].join("\n");
}

function time(value: string | null) {
  return value ? value.slice(0, 5) + " IST" : "Unknown";
}
