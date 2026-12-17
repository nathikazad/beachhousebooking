import moment from "moment-timezone";
import { array, mixed, number, object, string, ValidationError } from "yup";
import { CrmInputError, normalizePhone, replacementSchema } from "./contracts";
import { VENUES } from "./functionChoices";
import type { HoldAction } from "./holds";

const id = string().uuid().lowercase().required();
const base = { event_id: id, revision: number().integer().positive().max(2147483647).required() };
const bookingId = string()
  .required()
  .matches(/^[1-9]\d{0,18}$/)
  .test("bigint", "Invalid Booking ID", (value) => value.length < 19 || value <= "9223372036854775807");

export function isBookingId(value: unknown): value is string {
  return bookingId.isValidSync(value, { strict: true });
}

// Only the CRM field accepts staff detail links. Compare the literal path before
// any URL normalization and discard Booking's return filters, which can include a name or phone.
const returnFilters = new Set([
  "returnTo", "searchText", "dateMode", "dateFrom", "dateTo", "dateMonth", "dateYear",
  "properties", "starred", "paymentPending", "status", "createdBy",
]);
export function bookingNumber(input: string, origin: string) {
  let value = input.trim();
  const prefix = origin + "/protected/booking/";
  if (value.startsWith(prefix)) {
    const detail = /^(\d+)(?:\?([^\s?#]+))?$/.exec(value.slice(prefix.length));
    if (!detail) return null;
    const query = new URLSearchParams(detail[2]);
    if (Array.from(query.keys()).some((key) => !returnFilters.has(key))) return null;
    value = detail[1];
  }
  return isBookingId(value) ? value : null;
}

const signature = string()
  .required()
  .matches(/^[a-f0-9]{64}$/);
const reviewed = { ...base, request_id: id, review: signature };
const selection = {
  ...base,
  booking_id: bookingId,
  functions: array(id)
    .required()
    .min(1)
    .test("unique", "Repeated function", (ids) => new Set(ids).size === ids.length),
};
const commands = {
  list: object({ ...base, action: mixed<"list">().oneOf(["list"]).required() }),
  preview: object({ ...selection, action: mixed<"preview">().oneOf(["preview"]).required() }),
  link: object({
    ...selection,
    action: mixed<"link">().oneOf(["link"]).required(),
    proof: signature,
    request_id: id,
  }),
  release: object({
    ...reviewed,
    action: mixed<"release">().oneOf(["release"]).required(),
    booking_id: bookingId,
  }),
  convert: object({ ...reviewed, action: mixed<"convert">().oneOf(["convert"]).required() }),
  reopen: object({
    ...reviewed,
    action: mixed<"reopen">().oneOf(["reopen"]).required(),
    owner: id,
    item: replacementSchema,
  }),
};

export function parseBookingCommand(input: unknown) {
  if (!input || typeof input !== "object" || !("action" in input)) throw new CrmInputError("action");
  const { action } = input;
  if (
    action !== "list" &&
    action !== "preview" &&
    action !== "link" &&
    action !== "reopen" &&
    action !== "release" &&
    action !== "convert"
  )
    throw new CrmInputError("action");
  try {
    return commands[action].noUnknown().required().validateSync(input, { strict: true });
  } catch (error) {
    if (error instanceof ValidationError) throw new CrmInputError(error.path || "input");
    throw error;
  }
}

export type BookingCommand = ReturnType<typeof parseBookingCommand>;
export type Reservation = {
  id: string;
  revision?: number;
  inventory?: "verified" | "ended" | "uncertain";
  status: string | null;
  name: string;
  phone: string;
  periods: { start: string; end: string; properties: string[]; name?: string; guests?: number | null }[];
};
export type Link = {
  id: string;
  functions: string[];
  covered: string[];
  booking: Reservation | null;
  verified_status: string;
  current: string[];
  names: Record<string, string>;
  retired: boolean;
};
// A missing row is distinguished from denied access on the server. The
// historical link remains until a new reservation or an actual edit.
export function ended({ booking }: Pick<Link, "booking">) {
  return booking === null || booking.inventory === "ended";
}
export type VenueAvailability =
  | { kind: "available" | "unsupported" | "review" }
  | { kind: "booked"; bookingId: string }
  | { kind: "held_here" | "held_elsewhere" | "held"; holder: string | null; start: string; end: string };
// Keyed by saved function ID, then the exact CRM venue. An absent check
// (including an older server response) never means the time is free.
export type Availability = Record<string, Record<string, VenueAvailability>>;
export type LinkedPeriod = { start: string; end: string; venues: string[]; guests: number | null };
export type BookingList = {
  review: string;
  links: Link[];
  covered: string[];
  availability?: Availability | null;
  actions?: Record<string, HoldAction>;
  linkedPeriods?: Record<string, LinkedPeriod>;
  removal?: { function_id: string; proof: string | null };
};
export type Preview = { booking: Reservation; proof: string; converts: boolean };
export const bookingProblems = {
  conflict: "This time is no longer available. Check who has it in Booking.",
  uncertain: "Couldn’t verify availability. Refresh the event to check again.",
  scope: "Check the entire reservation in Booking. Some dates or venues aren’t covered by this event.",
  invalid: "Check the Booking number and all required fields.",
  denied: "Couldn’t verify staff access. Check your access and try again.",
  missing: "Booking not found. Check the number and try again.",
  duplicate: "This booking or function is already linked. Refresh the event to check its links.",
  release_first: "Review and release the invalid coverage before linking this function again.",
  ineligible: "Only Preconfirmed holds and Confirmed reservations can be linked.",
  customer: "The customer’s name and phone must match the same event contact.",
  schedule: "Check the date, times and venues for each selected function against Booking.",
  changed: "Booking changed. Check the latest details again.",
  stale: "This event changed. Refresh the event and check the latest details.",
  retry: "Couldn’t verify the result. Try again or refresh the event.",
};
export type BookingProblem = keyof typeof bookingProblems;
export function bookingStatus(status: string | null) {
  switch (status) {
    case "preconfirmed":
      return "Preconfirmed · Hold";
    case "confirmed":
      return "Confirmed";
    case "cancelled":
      return "Cancelled";
    case "inquiry":
      return "Inquiry";
    case "quotation":
      return "Quotation";
    default:
      return "Status unavailable";
  }
}

export type RequestedFunction = {
  id: string;
  day: string | null;
  start: string | null;
  end: string | null;
  venues: string[];
  linkedPeriod?: LinkedPeriod;
};
type Customer = { name: string; phone: string };
const normalized = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
const venueKey = (value: string) => normalized(value).replace(/ /g, "");
export function propertyName(value: string) {
  return [...VENUES, "Castle"].find((name) => venueKey(name) === venueKey(value)) ?? value;
}
const zone = "Asia/Kolkata";

// Test each period independently. An event spanning Friday and Sunday does
// not reserve Saturday, or the other property's time slot.
export function matchesPeriod(item: RequestedFunction, period: Reservation["periods"][number]) {
  if (!item.day || !period.properties?.length || !period.start || !period.end) return false;
  if (![period.start, period.end].every((value) => /(Z|[+-]\d\d:?\d\d)$/i.test(value))) return false;
  const from = moment.tz(period.start, moment.ISO_8601, true, zone);
  const to = moment.tz(period.end, moment.ISO_8601, true, zone);
  if (!from.isBefore(to)) return false;
  const day = moment.tz(item.day, "YYYY-MM-DD", true, zone);
  const at = (time: string) => moment.tz(item.day + "T" + time, moment.ISO_8601, true, zone);
  const start = item.start ? at(item.start) : day;
  const end = item.end ? at(item.end) : day.clone().add(1, "day");
  if (item.start && item.end && end.isBefore(start)) end.add(1, "day");
  if (
    !start.isBefore(to) ||
    !end.isAfter(from) ||
    (item.start && start.isBefore(from)) ||
    (item.end && end.isAfter(to))
  )
    return false;
  const venues = period.properties.map(venueKey);
  return item.venues.every((venue) => venues.includes(venueKey(venue)));
}

export function mismatch(booking: Reservation, contacts: Customer[], items: RequestedFunction[]) {
  if (booking.status !== "preconfirmed" && booking.status !== "confirmed") return "ineligible";
  let phone;
  try {
    phone = normalizePhone(booking.phone);
  } catch {
    return "customer";
  }
  if (!contacts.some((c) => c.phone === phone && normalized(c.name) === normalized(booking.name)))
    return "customer";
  if (!items.length || items.some((item) => !booking.periods.some((p) => matchesPeriod(item, p))))
    return "schedule";
  return null;
}
