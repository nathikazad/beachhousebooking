import { User } from "./auth";

import { BookingDB, BookingForm, convertIndianTimeToUTC } from "./bookingType";
import {
  createBooking,
  appendHoldRelease,
  lockBookingInventory,
  lockCurrentBooking,
  findBookingConflicts,
  updateBooking,
} from "./db";
import { QueryExecutor, withTransaction } from "./helper";
import {
  BookingConflict,
  BookingConflictError,
  formatBookingConflictMessage,
  isBlockingStatus,
  normalizeBookingToOccupancies,
} from "./occupancy";
import { validateBookingFinancials } from "./financials";
import { normalizeBookingTax } from "./gst";
import {
  needsCalendarSync,
  removeMarkedEvents,
} from "./calendar/calendarSyncModel";

export interface CalendarSyncPlan {
  bookingId: number;
  previousBooking: BookingDB | null;
  desiredBooking: BookingDB | null;
}

export interface BookingMutationResult {
  bookingId: number;
  calendarSync?: CalendarSyncPlan;
}

export interface BookingMutationOptions {
  executor?: QueryExecutor;
  expectedRevision?: number;
  recordTiming?: (name: string, duration: number) => void;
}

async function timed<T>(
  name: string,
  options: BookingMutationOptions,
  operation: () => Promise<T>
): Promise<T> {
  const startedAt = performance.now();
  try {
    return await operation();
  } finally {
    options.recordTiming?.(name, performance.now() - startedAt);
  }
}

function capitalizeString(str: string): string {
  return str.replace(/\b\w/g, l => l.toUpperCase());
}

// return boolean and error if double booking is detected
export async function checkForDoubleBooking(
  booking: BookingDB,
  executor?: QueryExecutor
): Promise<{
  doubleBooking: boolean;
  conflicts: BookingConflict[];
  error?: string;
}> {
  const conflicts = await findBookingConflicts(booking, executor);
  return {
    doubleBooking: conflicts.length > 0,
    conflicts,
    error:
      conflicts.length > 0
        ? formatBookingConflictMessage(conflicts)
        : undefined,
  };
}

export class StaleBookingError extends Error {
  constructor() {
    super("This booking changed or is no longer available. Reload and check the latest booking before trying again.");
    this.name = "StaleBookingError";
  }
}

export class InvalidBookingError extends Error {}

function prepareBooking(booking: BookingForm, user: User): BookingDB {
  if (
    !["Inquiry", "Quotation", "Preconfirmed", "Confirmed"].includes(booking.status) ||
    !["Stay", "Event"].includes(booking.bookingType)
  ) {
    throw new InvalidBookingError("Choose a valid booking type and status.");
  }
  const newBooking: BookingDB = removeMarkedEvents(normalizeBookingTax({
    ...booking,
    startDateTime: booking.startDateTime!,
    endDateTime: booking.endDateTime!,
    client: {
      ...booking.client,
      name: capitalizeString(booking.client.name)
    },
    encodingVersion: 2,
    createdDateTime: (booking as BookingDB).createdDateTime ? convertIndianTimeToUTC((booking as BookingDB).createdDateTime) : new Date().toISOString(),
    createdBy: {
      id: user.id,
      name: user.displayName || "Anonymous",
    },
    updatedDateTime: new Date().toISOString(),
    updatedBy: {
      id: user.id,
      name: user.displayName || "Anonymous",
    },
    payments: booking.payments.map(payment => {
      return {
        ...payment,
        receivedBy: payment.receivedBy || {
          id: user.id,
          name: user.displayName || "Anonymous",
        },
        dateTime: payment.dateTime || new Date().toISOString()
      }
    })
  }));
  // TODO: add ids after booking id is generated, to reduce chance of collission
  for (let event of newBooking.events) {
    event.eventId = event.eventId || Math.floor(Math.random() * 1000000);
    for (let cost of event.costs) {
      cost.costId = cost.costId || Math.floor(Math.random() * 1000000);
    }
  }
  for (let payment of newBooking.payments) {
    payment.paymentId = payment.paymentId || Math.floor(Math.random() * 1000000);
  }
  if (newBooking.clientViewId === undefined) {
    newBooking.clientViewId = Math.floor(Math.random() * 1000000).toString();
  }
  try {
    validateBookingFinancials(newBooking, Boolean(newBooking.bookingId));
  } catch (error) {
    if (!(error instanceof Error) || error.constructor !== Error) throw error;
    throw new InvalidBookingError(error.message);
  }

  return newBooking;
}

// The caller must send the history count it actually edited. Every Booking
// save appends one entry. A fresh server read alone cannot detect a stale draft.
async function currentBooking(db: QueryExecutor, bookingId: number, revision?: number) {
  if (!Number.isSafeInteger(bookingId) || bookingId <= 0 ||
      revision === undefined || !Number.isSafeInteger(revision) || revision <= 0) {
    throw new StaleBookingError();
  }
  const current = await lockCurrentBooking(db, bookingId, revision);
  if (!current) throw new StaleBookingError();
  return current;
}

function mutationResult(
  bookingId: number, previousBooking: BookingDB | null, desiredBooking: BookingDB
): BookingMutationResult {
  return {
    bookingId,
    calendarSync: needsCalendarSync(previousBooking, desiredBooking)
      ? { bookingId, previousBooking, desiredBooking }
      : undefined,
  };
}

async function saveInTransaction(
  db: QueryExecutor,
  booking: BookingDB,
  user: User,
  options: BookingMutationOptions
): Promise<BookingMutationResult> {
  const id = booking.bookingId;
  const previous = id === undefined ? null : await timed("booking_read", options, () =>
    currentBooking(db, id, options.expectedRevision)
  );
  if (previous) {
    booking.createdBy = previous.createdBy;
    booking.clientViewId = previous.clientViewId ?? booking.clientViewId;
  }
  // Summary dates on an Event inquiry do not identify any occupied venue.
  // Each remaining event needs its own period when the booking starts blocking.
  const periods = normalizeBookingToOccupancies(booking);
  if (isBlockingStatus(booking.status) && (
    !periods.length || (booking.bookingType === "Event" && booking.events.some(event => !event.properties.length))
  )) {
    throw new InvalidBookingError("Choose a venue and dates for the stay or for each event before reserving.");
  }
  await lockBookingInventory(db, id, periods);
  // Run this statement AFTER waiting so it sees the previous holder's commit.
  if (periods.length) {
    const { conflicts } = await timed("conflicts", options, () =>
      checkForDoubleBooking(booking, db)
    );
    if (conflicts.length) throw new BookingConflictError(conflicts);
  }
  const bookingId = await timed("database_write", options, async () => {
    if (id === undefined) return createBooking(booking, user.displayName ?? user.id, db);
    await updateBooking(booking, id, db);
    return id;
  });
  return mutationResult(bookingId, previous, booking);
}

export async function mutateBookingState(
  booking: BookingForm,
  user: User,
  options: BookingMutationOptions = {}
): Promise<BookingMutationResult> {
  if ((booking.bookingId === undefined) !== (options.expectedRevision === undefined)) {
    throw new StaleBookingError();
  }
  const prepared = prepareBooking(booking, user);
  try {
    return await withTransaction(async db => {
      await db.query("SET LOCAL lock_timeout = '5s'");
      return saveInTransaction(db, prepared, user, options);
    }, options.executor);
  } catch (error) {
    // Constraint errors abort a transaction. Only look up details after rollback.
    return throwFriendlyConstraintConflict(error, prepared, options.executor);
  }
}

// SAVEPOINT also fails before any write on an autocommit connection. Releasing
// it keeps the locks and the reservation private until the caller commits.
async function inCallerTransaction<T>(db: QueryExecutor, operation: () => Promise<T>) {
  await db.query("SAVEPOINT booking_mutation");
  try {
    const result = await operation();
    await db.query("RELEASE SAVEPOINT booking_mutation");
    return result;
  } catch (error) {
    await db.query("ROLLBACK TO SAVEPOINT booking_mutation");
    await db.query("RELEASE SAVEPOINT booking_mutation");
    throw error;
  }
}

export async function createPreconfirmedInTransaction(
  db: QueryExecutor, booking: BookingForm, user: User
): Promise<BookingMutationResult> {
  if (booking.bookingId !== undefined || booking.status !== "Preconfirmed") {
    throw new InvalidBookingError("A new Preconfirmed hold is required.");
  }
  const prepared = prepareBooking(booking, user);
  try {
    return await inCallerTransaction(db, () => saveInTransaction(db, prepared, user, {}));
  } catch (error) {
    return throwFriendlyConstraintConflict(error, prepared, db);
  }
}

export async function releasePreconfirmedInTransaction(
  db: QueryExecutor, bookingId: number, expectedRevision: number, user: User
): Promise<BookingMutationResult> {
  return inCallerTransaction(db, async () => {
    const previous = await currentBooking(db, bookingId, expectedRevision);
    if (previous.status !== "Preconfirmed") throw new StaleBookingError();
    await lockBookingInventory(db, bookingId, []);
    const change = {
      status: "Inquiry" as const,
      updatedDateTime: new Date().toISOString(),
      updatedBy: { id: user.id, name: user.displayName || "Anonymous" },
    };
    await appendHoldRelease(db, bookingId, change);
    return mutationResult(bookingId, previous, { ...previous, ...change });
  });
}

async function throwFriendlyConstraintConflict(
  error: unknown,
  booking: BookingDB,
  executor?: QueryExecutor
): Promise<never> {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23P01"
  ) {
    const conflicts = await findBookingConflicts(booking, executor);
    if (conflicts.length > 0) {
      throw new BookingConflictError(conflicts);
    }
  }

  throw error;
}

export async function deleteBooking(
  bookingId: number,
  expectedRevision: number,
  executor?: QueryExecutor
): Promise<CalendarSyncPlan> {
  return withTransaction(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    const booking = await currentBooking(client, bookingId, expectedRevision);
    await lockBookingInventory(client, bookingId, []);
    await client.query('DELETE FROM bookings WHERE id = $1', [bookingId]);
    return {
      bookingId,
      previousBooking: booking,
      desiredBooking: null,
    };
  }, executor);
}
