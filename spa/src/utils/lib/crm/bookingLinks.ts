import moment from "moment-timezone";
import { string } from "yup";
import { normalizePhone } from "./contracts";
import { VENUES } from "./functionChoices";
import type { HoldAction } from "./holds";

const bookingId = string()
  .required()
  .matches(/^[1-9]\d{0,18}$/)
  .test("bigint", "Invalid Booking ID", (value) => value.length < 19 || value <= "9223372036854775807");

export function isBookingId(value: unknown): value is string {
  return bookingId.isValidSync(value, { strict: true });
}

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
export const bookingProblems = {
  conflict: "This time is no longer available. Check who has it in Booking.",
  uncertain: "Couldn’t verify availability. Refresh the event to check again.",
  scope: "Check the entire reservation in Booking. Some dates or venues aren’t covered by this event.",
  invalid: "Check the reservation details and required fields.",
  denied: "Couldn’t verify staff access. Check your access and try again.",
  customer: "Check the primary customer before holding this date.",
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
