import { stayDraft, stayInput, type StayDraft } from "./stays";
import { CrmInputError, parseFunction, type FunctionInput } from "./contracts";
import type { EventRecord } from "./reads";
import { functionChoices, type FunctionChoices } from "./functionChoices";

export type FunctionDraft = {
  key: string;
  name: string;
  guest_count: string;
  event_date: string;
  start_time: string;
  end_time: string;
  notes: string;
  choices: FunctionChoices;
  stays?: StayDraft[];
};

export function functionDraft(row?: EventRecord["functions"][number]): FunctionDraft {
  return {
    choices: functionChoices(row?.choices),
    stays: row?.stays?.length
      ? row.stays.map((stay) => stayDraft(stay, `${row.id}:${stay.position}`))
      : undefined,
    key: row?.id ?? crypto.randomUUID(),
    name: row?.name ?? "",
    guest_count: row?.guest_count?.toString() ?? "",
    event_date: row?.event_date ?? "",
    start_time: row?.start_time?.slice(0, 5) ?? "",
    end_time: row?.end_time?.slice(0, 5) ?? "",
    notes: row?.notes ?? "",
  };
}

export function functionInput(draft: FunctionDraft): FunctionInput {
  const { name, event_date, start_time, end_time, notes } = draft;
  const guests = draft.guest_count.trim();
  if (guests && !/^\d+$/.test(guests)) throw new CrmInputError("guest_count");
  return parseFunction({
    name,
    event_date,
    start_time,
    end_time,
    notes,
    choices: draft.choices,
    ...(draft.stays && { stays: draft.stays.map(stayInput).filter((row) => row !== null) }),
    guest_count: guests ? Number(guests) : null,
  });
}

type Schedule = Pick<FunctionInput, "name" | "event_date" | "start_time">;

// Input order is insertion order (position on reads). Never renumber storage
// when editing a date or confuse a card number with a persistent identity.
export function orderFunctions<T extends Schedule>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      (a.event_date || "99999").localeCompare(b.event_date || "99999") ||
      (a.start_time?.slice(0, 5) || "99").localeCompare(b.start_time?.slice(0, 5) || "99"),
  );
}

export function functionSummary(items: readonly Schedule[]) {
  const sorted = orderFunctions(items);
  const dated = sorted.filter((item) => item.event_date);
  return {
    count: items.length,
    names: sorted.map((item) => item.name),
    firstDate: dated[0]?.event_date ?? null,
    lastDate: dated[dated.length - 1]?.event_date ?? null,
  };
}

function dateLabel(day: string, options: Intl.DateTimeFormatOptions) {
  return new Date(day + "T00:00:00Z").toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
}

export function functionPeriod(items: readonly Schedule[]) {
  const { firstDate, lastDate } = functionSummary(items);
  if (!firstDate || !lastDate) return "Date pending";
  const month = (value: string) => dateLabel(value, { month: "long", year: "numeric" });
  if (firstDate.slice(0, 7) === lastDate.slice(0, 7)) return month(firstDate);
  return month(firstDate) + " – " + month(lastDate);
}

function clock(value: string, showMinutes = false) {
  const hours = Number(value.slice(0, 2));
  const minutes = value.slice(3, 5);
  if (!showMinutes && hours === 12 && minutes === "00") return "noon";
  return (
    (hours % 12 || 12) +
    (!showMinutes && minutes === "00" ? "" : ":" + minutes) +
    (hours < 12 ? " am" : " pm")
  );
}

export function scheduleParts(
  { event_date, start_time, end_time }: FunctionDraft,
  format: "compact" | "card" = "compact",
) {
  const date = event_date
    ? dateLabel(event_date, {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "Date pending";
  const time =
    start_time && end_time
      ? clock(start_time, format === "card") + " – " + clock(end_time, format === "card")
      : start_time
        ? "From " + clock(start_time)
        : end_time
          ? "Until " + clock(end_time)
          : "Time pending";
  return {
    date: format === "card" ? date : date.replace(",", ""),
    time: time + (start_time || end_time ? " IST" : ""),
  };
}

export function scheduleLabel(item: FunctionDraft) {
  const { date, time } = scheduleParts(item);
  return date + " · " + time;
}
