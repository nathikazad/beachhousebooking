import {
  createPreconfirmedInTransaction,
  releasePreconfirmedInTransaction,
  InvalidBookingError,
  StaleBookingError,
  type CalendarSyncPlan,
} from "../booking";
import { BookingError } from "./bookingCoverage.server";
import { handleReservation } from "./holds.server";

export { BookingError };

const operations = { createPreconfirmedInTransaction, releasePreconfirmedInTransaction };

export async function bookingLinks(
  token: string,
  input: unknown,
  afterCommit?: (plan: CalendarSyncPlan) => void,
) {
  const { result, calendarSync } = await handleReservation(token, input, operations).catch((error) => {
    if (error instanceof StaleBookingError) throw new BookingError("changed");
    if (error instanceof InvalidBookingError) throw new BookingError("invalid");
    throw error;
  });
  // The outer transaction committed the inventory, mapping and receipt.
  // Replays and read-only requests never carry a synchronization plan.
  if (calendarSync) afterCommit?.(calendarSync);
  return result;
}
