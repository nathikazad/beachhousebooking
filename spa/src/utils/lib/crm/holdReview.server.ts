import { convertStringOnlyToProperty, defaultForm, type BookingForm } from "../bookingType";
import { isOpenStage } from "./contracts";
import { requestedTime } from "./availability.server";
import {
  matchesPeriod,
  propertyName,
  type Availability,
  type Link,
  type RequestedFunction,
} from "./bookingLinks";
import type { HoldAction, MissingDetails, ReviewPeriod } from "./holds";

export type ScheduledFunction = RequestedFunction & { name: string; guests: number | null };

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

function summary({ id, name, guests }: ScheduledFunction) {
  return { id, name, guests };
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
    if (
      !affected.length ||
      !venues.length ||
      venues.some((venue) => !affected.some((item) => item.venues.includes(venue)))
    )
      return null;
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
