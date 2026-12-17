import { convertStringOnlyToProperty, defaultForm, type BookingForm } from "../bookingType";
import { isOpenStage } from "./contracts";
import { india } from "./today";
import { requestedTime } from "./availability.server";
import {
  bookingProperty,
  matchesPeriod,
  propertyName,
  type Availability,
  type Link,
  type RequestedFunction,
} from "./bookingLinks";
import type { HoldAction, MissingDetails, ReviewPeriod } from "./holds";

export type ScheduledFunction = RequestedFunction & {
  name: string;
  guests: number | null;
  bookingGuests?: number;
};

// Older staff-verified links could contain only a date. Show the actual
// Booking slot only if one live linked period unambiguously covers it.
// Never backfill the inquiry from a similar contact or an unlinked booking.
export function linkedSchedule(item: ScheduledFunction, links: Link[]): ScheduledFunction {
  if (!item.day || (item.start && item.end && !requestedTime(item))) return item;
  const current = links.filter((link) => link.current.includes(item.id));
  if (current.length !== 1 || !current[0].covered.includes(item.id)) return item;
  const booking = current[0].booking;
  if (booking?.inventory !== "verified") return item;
  const matches = booking.periods.filter((period) => matchesPeriod(item, period));
  if (matches.length !== 1) return item;
  const { start, end, properties, guests } = matches[0];
  // Guest edits in CRM do not amend Booking. Expose a difference without
  // treating a count as authority to change a reservation or its coverage.
  const bookingGuests =
    typeof guests === "number" && Number.isInteger(guests) && guests >= 0 ? guests : undefined;
  const counts = bookingGuests !== undefined && item.guests !== bookingGuests ? { bookingGuests } : {};
  if (item.start && item.end && item.venues.length) return { ...item, ...counts };
  const venues = item.venues.length ? item.venues : properties.map(propertyName);
  if (!item.venues.length && venues.length !== 1) return item;
  const count = item.guests ?? bookingGuests ?? null;
  return { ...item, ...counts, venues, guests: count, linkedPeriod: { start, end, venues, guests: count } };
}

function everyDateMapped(period: { start: string; end: string }, affected: ScheduledFunction[]) {
  const days = new Set(affected.map((item) => item.day));
  const start = india(period.start).startOf("day");
  const last = india(period.end).subtract(1, "ms").startOf("day");
  if (!start.isValid() || !last.isValid() || last.isBefore(start) || last.diff(start, "days") >= days.size)
    return false;
  while (!start.isAfter(last)) {
    if (!days.has(start.format("YYYY-MM-DD"))) return false;
    start.add(1, "day");
  }
  return true;
}

export function completeFunction(item: ScheduledFunction, fill: MissingDetails): ScheduledFunction | null {
  if (
    (fill.event_date !== undefined && item.day !== null) ||
    (fill.start_time !== undefined && item.start !== null) ||
    (fill.end_time !== undefined && item.end !== null) ||
    (fill.guest_count !== undefined && item.guests !== null) ||
    (fill.venues !== undefined && item.venues.length)
  )
    return null;

  const value = {
    ...item,
    day: item.day ?? fill.event_date ?? null,
    start: item.start ?? fill.start_time ?? null,
    end: item.end ?? fill.end_time ?? null,
    guests: item.guests ?? fill.guest_count ?? null,
    venues: fill.venues ?? item.venues,
  };
  return value.venues.length && value.guests !== null && requestedTime(value) ? value : null;
}

function summary({ id, name, guests, bookingGuests }: ScheduledFunction) {
  return {
    id,
    name,
    guests,
    ...(bookingGuests !== undefined && guests !== bookingGuests && { bookingGuests }),
  };
}

export function holdPeriod(item: ScheduledFunction): ReviewPeriod | null {
  const time = requestedTime(item);
  return time && item.venues.length && item.guests !== null
    ? { ...time, venues: item.venues, functions: [summary(item)] }
    : null;
}

// Booking releases the whole reservation. A match for the button's function
// alone cannot authorize releasing a sibling date or an extra property.
export function releasePeriods(
  link: Link,
  functions: ScheduledFunction[],
  availability: Availability | null,
) {
  const { booking, current, covered } = link;
  if (
    !booking ||
    booking.status !== "preconfirmed" ||
    booking.inventory !== "verified" ||
    !booking.revision ||
    !Number.isSafeInteger(Number(booking.id)) ||
    !booking.periods.length ||
    !current.length ||
    current.some((id) => !covered.includes(id))
  )
    return null;
  const items = functions.filter((item) => current.includes(item.id));
  if (items.length !== current.length) return null;
  const result: ReviewPeriod[] = [];
  const seen = new Set<string>();
  for (const period of booking.periods) {
    const affected = items.filter((item) => matchesPeriod(item, period));
    const venues = period.properties.map(propertyName);
    if (!affected.length || !venues.length) return null;
    // A Friday function at one venue cannot cover Friday at another.
    for (const venue of venues) {
      const atVenue = affected.filter((item) => item.venues.includes(venue));
      if (!everyDateMapped(period, atVenue)) return null;
    }
    for (const item of affected) {
      if (seen.has(item.id) || !item.venues.length || !requestedTime(item)) return null;
      for (const venue of item.venues) {
        const slot = availability?.[item.id]?.[venue];
        if (
          slot?.kind !== "held_here" ||
          Date.parse(slot.start) !== Date.parse(period.start) ||
          Date.parse(slot.end) !== Date.parse(period.end)
        )
          return null;
      }
      seen.add(item.id);
    }
    result.push({ start: period.start, end: period.end, venues, functions: affected.map(summary) });
  }
  return seen.size === current.length ? result : null;
}

export function holdActions(
  stage: string,
  functions: ScheduledFunction[],
  links: Link[],
  availability: Availability | null,
) {
  const actions: Record<string, HoldAction> = {};
  if (!availability) return actions;
  if (isOpenStage(stage)) {
    for (const item of functions) {
      if (links.some((link) => link.current.includes(item.id))) continue;
      if (item.venues.some((venue) => !bookingProperty(venue))) continue;
      if (!item.day || !item.start || !item.end || !item.venues.length) {
        actions[item.id] = "complete";
      } else if (item.venues.every((v) => availability[item.id]?.[v]?.kind === "available")) {
        actions[item.id] = "hold";
      }
    }
  }
  for (const link of links) {
    if (releasePeriods(link, functions, availability)) {
      for (const id of link.current) actions[id] = "release_hold";
    }
  }
  return actions;
}

// Build only the reviewed fields. CRM notes, other contacts, estimates and
// requested services are private or unconfirmed and never become charges.
export function preconfirmedForm(period: ReviewPeriod, client: BookingForm["client"]): BookingForm {
  const [item] = period.functions;
  const properties = period.venues.map(convertStringOnlyToProperty);
  const { start: startDateTime, end: endDateTime } = period;
  if (period.functions.length !== 1 || item.guests === null || !properties.length)
    throw new Error("Incomplete hold");
  const slot = { startDateTime, endDateTime, properties, numberOfGuests: item.guests };
  return {
    ...defaultForm(),
    ...slot,
    client,
    status: "Preconfirmed",
    bookingType: "Event",
    events: [
      {
        ...slot,
        eventName: item.name,
        notes: "",
        valetService: false,
        djService: false,
        kitchenService: false,
        overNightStay: false,
        overNightGuests: 0,
        markForDeletion: false,
        costs: [],
        finalCost: 0,
      },
    ],
  };
}
