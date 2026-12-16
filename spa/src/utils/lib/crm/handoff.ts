import { formatRupees } from "./pricing";
import { orderFunctions } from "./functions";
import type { EventRecord } from "./reads";

type HandoffFunction = Pick<
  EventRecord["functions"][number],
  "id" | "name" | "event_date" | "start_time" | "end_time" | "guest_count"
> & { choices?: { venues: readonly string[] } | null };

const singleLine = (value?: string) => value?.replace(/\s+/g, " ").trim() || "Unknown";

export function handoffFunctions(items: readonly HandoffFunction[], coveredFunctionIds: readonly string[]) {
  return orderFunctions(items).map((item, index) => ({
    ...item,
    number: index + 1,
    covered: coveredFunctionIds.includes(item.id),
  }));
}

// Copy only the selected dates and primary contact. An estimate, budget or
// historical offer says nothing about agreement for this particular subset.
export function handoffSummary(
  contacts: readonly Pick<EventRecord["contacts"][number], "is_primary" | "person">[],
  functions: ReturnType<typeof handoffFunctions>,
  selectedIds: readonly string[],
  agreedPaise: number | null,
) {
  const selected = functions.filter((item) => !item.covered && selectedIds.includes(item.id));
  if (!selected.length) return null;
  const customer = contacts.find((contact) => contact.is_primary)?.person;
  return [
    "Customer: " + singleLine(customer?.full_name),
    "Phone: " + singleLine(customer?.phone_e164),
    ...selected.flatMap((item) => [
      "",
      item.number + ". " + singleLine(item.name),
      "Date: " + (item.event_date ?? "Unknown"),
      "Start: " + time(item.start_time) + " · End: " + time(item.end_time),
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
