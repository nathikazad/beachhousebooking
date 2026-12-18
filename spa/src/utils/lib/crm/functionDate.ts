import moment from "moment-timezone";

export type DateFields = { event_date?: string | null; event_month?: string | null };
export type FunctionDate =
  | { kind: "exact"; day: string }
  | { kind: "month"; month: string }
  | { kind: "undecided" };

export const dateStatuses = [
  { value: "exact", label: "Exact date" },
  { value: "month", label: "Month only" },
  { value: "undecided", label: "Not decided" },
] as const;

export function isCalendarDay(value: string) {
  return !value.startsWith("0000-") && moment.utc(value, "YYYY-MM-DD", true).isValid();
}

export function isCalendarMonth(value: string) {
  return /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

// The two persisted answers are mutually exclusive. Precision needs no third column.
export function functionDate({ event_date, event_month }: DateFields): FunctionDate {
  if (event_date) return { kind: "exact", day: event_date };
  if (event_month) return { kind: "month", month: event_month };
  return { kind: "undecided" };
}

export function knownMonth({ event_date, event_month }: DateFields) {
  return event_date?.slice(0, 7) || event_month || null;
}

export function monthLabel(month: string) {
  return moment.months()[Number(month.slice(5)) - 1] + " " + month.slice(0, 4);
}

export function functionDateLabel(fields: DateFields, format = "D MMM YYYY") {
  const date = functionDate(fields);
  if (date.kind === "exact") return moment.utc(date.day, "YYYY-MM-DD", true).format(format);
  if (date.kind === "month") return monthLabel(date.month);
  return "Date not decided";
}

// Sort within the same month by actual day first. Keep insertion order for equal
// answers. In particular, historical times without dates do not order the group.
export function compareFunctionDates(a: DateFields, b: DateFields) {
  const from = knownMonth(a);
  const to = knownMonth(b);
  if (!from || !to) return Number(!from) - Number(!to);
  if (from !== to) return from.localeCompare(to);
  if (!a.event_date || !b.event_date) return Number(!a.event_date) - Number(!b.event_date);
  return a.event_date.localeCompare(b.event_date);
}
