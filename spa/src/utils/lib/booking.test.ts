import { beforeEach, describe, expect, it, vi } from "vitest";
import { BookingForm, Property } from "./bookingType";
import { BookingConflictError } from "./occupancy";

const mocks = vi.hoisted(() => ({
  createBooking: vi.fn(),
  lockCurrentBooking: vi.fn(),
  lockBookingInventory: vi.fn(),
  appendHoldRelease: vi.fn(),
  findBookingConflicts: vi.fn(),
  updateBooking: vi.fn(),
  transactionQuery: vi.fn(),
}));

vi.mock("./db", () => ({
  createBooking: mocks.createBooking,
  lockCurrentBooking: mocks.lockCurrentBooking,
  lockBookingInventory: mocks.lockBookingInventory,
  appendHoldRelease: mocks.appendHoldRelease,
  findBookingConflicts: mocks.findBookingConflicts,
  updateBooking: mocks.updateBooking,
}));

vi.mock("./helper", () => ({
  withTransaction: vi.fn(async (callback) =>
    callback({ query: mocks.transactionQuery })
  ),
}));

import {
  createPreconfirmedInTransaction, deleteBooking, InvalidBookingError,
  mutateBookingState, releasePreconfirmedInTransaction, StaleBookingError,
} from "./booking";

const db = { query: mocks.transactionQuery };
const user = { id: "user-1", displayName: "Tester" };

function confirmedStay(): BookingForm {
  return {
    bookingType: "Stay",
    client: { name: "Candidate", phone: "123" },
    numberOfGuests: 2,
    notes: "",
    properties: [Property.Castle],
    status: "Confirmed",
    startDateTime: "2026-06-25T08:30:00.000Z",
    endDateTime: "2026-06-25T17:30:00.000Z",
    events: [],
    costs: [],
    totalCost: 0,
    payments: [],
    paymentMethod: "Cash",
    starred: false,
    paid: 0,
    outstanding: 0,
    afterTaxTotal: 0,
    tax: 0,
    securityDeposit: {
      originalSecurityAmount: 0,
      paymentMethod: "Cash",
      dateReturned: undefined,
      amountReturned: 0,
    },
    createdDateTime: undefined,
  };
}

describe("mutateBookingState conflict validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createBooking.mockResolvedValue(42);
  });

  it("stops before persistence and returns every Supabase conflict", async () => {
    mocks.findBookingConflicts.mockResolvedValue([
      {
        bookingId: 3046,
        clientName: "Ganga",
        status: "confirmed",
        eventKey: "stay",
        eventName: "Stay",
        property: "castle",
        existingStartsAt: "2026-06-25T08:30:00.000Z",
        existingEndsAt: "2026-06-26T17:30:00.000Z",
        overlapStartsAt: "2026-06-25T08:30:00.000Z",
        overlapEndsAt: "2026-06-25T17:30:00.000Z",
      },
      {
        bookingId: 4000,
        clientName: "Another guest",
        status: "preconfirmed",
        eventKey: "event-1",
        eventName: "Reception",
        property: "castle",
        existingStartsAt: "2026-06-25T09:00:00.000Z",
        existingEndsAt: "2026-06-25T10:00:00.000Z",
        overlapStartsAt: "2026-06-25T09:00:00.000Z",
        overlapEndsAt: "2026-06-25T10:00:00.000Z",
      },
    ]);

    const promise = mutateBookingState(confirmedStay(), {
      id: "user-1",
      displayName: "Tester",
    });

    await expect(promise).rejects.toMatchObject({
      name: "BookingConflictError",
      conflicts: expect.arrayContaining([
        expect.objectContaining({ bookingId: 3046 }),
        expect.objectContaining({ bookingId: 4000 }),
      ]),
    });
    await expect(promise).rejects.toBeInstanceOf(BookingConflictError);
    expect(mocks.createBooking).not.toHaveBeenCalled();
  });

  it("persists and returns a background Calendar plan when there are no conflicts", async () => {
    mocks.findBookingConflicts.mockResolvedValue([]);

    await expect(
      mutateBookingState(confirmedStay(), {
        id: "user-1",
        displayName: "Tester",
      })
    ).resolves.toMatchObject({
      bookingId: 42,
      calendarSync: {
        bookingId: 42,
        previousBooking: null,
        desiredBooking: expect.any(Object),
      },
    });

    expect(mocks.createBooking).toHaveBeenCalledWith(
      expect.any(Object),
      "Tester",
      db
    );
  });

  it("stops before persistence when a new financial item has no property", async () => {
    const booking = confirmedStay();
    booking.costs = [{ name: "Rent", amount: 1000 }];

    await expect(
      mutateBookingState(booking, {
        id: "user-1",
        displayName: "Tester",
      })
    ).rejects.toThrow("Select a property");

    expect(mocks.createBooking).not.toHaveBeenCalled();
  });

  it("does not return a Calendar plan when only non-calendar fields changed", async () => {
    const previous = {
      ...confirmedStay(),
      bookingId: 42,
      notes: "Before",
      createdBy: { id: "creator", name: "Creator" },
      updatedBy: { id: "creator", name: "Creator" },
      createdDateTime: "2026-01-01T00:00:00.000Z",
      updatedDateTime: "2026-01-01T00:00:00.000Z",
      encodingVersion: 2 as const,
      clientViewId: "view-42",
    };
    mocks.lockCurrentBooking.mockResolvedValue(previous);
    mocks.findBookingConflicts.mockResolvedValue([]);
    mocks.updateBooking.mockResolvedValue(undefined);

    const result = await mutateBookingState(
      { ...previous, notes: "After" },
      { id: "user-1", displayName: "Tester" },
      { expectedRevision: 1 }
    );

    expect(mocks.updateBooking).toHaveBeenCalledWith(
      expect.objectContaining({ notes: "After" }),
      42,
      db
    );
    expect(result).toMatchObject({ bookingId: 42 });
    expect(result.calendarSync).toBeUndefined();
  });
});

describe("deleteBooking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.lockCurrentBooking.mockResolvedValue({ ...confirmedStay(), bookingId: 2794 });
  });

  it("returns a Calendar deletion plan after SQL deletion", async () => {
    mocks.transactionQuery.mockResolvedValue({ rows: [] });

    const plan = await deleteBooking(2794, 1);

    expect(mocks.lockCurrentBooking).toHaveBeenCalledWith(db, 2794, 1);
    expect(mocks.lockBookingInventory).toHaveBeenCalledWith(db, 2794, []);
    expect(mocks.transactionQuery).toHaveBeenCalledWith(
      "DELETE FROM bookings WHERE id = $1",
      [2794]
    );
    expect(plan).toEqual({
      bookingId: 2794,
      previousBooking: expect.objectContaining({ bookingId: 2794 }),
      desiredBooking: null,
    });
  });
});

describe("Booking write guards", () => {
  const hold = { ...confirmedStay(), status: "Preconfirmed" as const };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createBooking.mockResolvedValue(42);
    mocks.findBookingConflicts.mockResolvedValue([]);
    mocks.lockCurrentBooking.mockResolvedValue({
      ...hold, bookingId: 42, updatedBy: { id: user.id, name: "Tester" },
      updatedDateTime: "2026-01-01T00:00:00.000Z",
    });
  });

  it.each([undefined, 0, -1, 1.5, "1", null])("rejects revision %s for edits and deletes", async value => {
    const expectedRevision = value as number;
    await expect(mutateBookingState({ ...hold, bookingId: 42 }, user, { expectedRevision }))
      .rejects.toBeInstanceOf(StaleBookingError);
    await expect(deleteBooking(42, expectedRevision)).rejects.toBeInstanceOf(StaleBookingError);
    expect(mocks.lockCurrentBooking).not.toHaveBeenCalled();
    expect(mocks.updateBooking).not.toHaveBeenCalled();
    expect(mocks.createBooking).not.toHaveBeenCalled();
    expect(mocks.transactionQuery).not.toHaveBeenCalledWith(expect.stringMatching(/DELETE/), expect.anything());
  });

  it("checks the original revision before the venues, conflict query and update", async () => {
    await mutateBookingState({ ...confirmedStay(), bookingId: 42 }, user, { expectedRevision: 7 });
    expect(mocks.lockCurrentBooking).toHaveBeenCalledWith(db, 42, 7);
    expect(mocks.lockCurrentBooking).toHaveBeenCalledBefore(mocks.lockBookingInventory);
    expect(mocks.lockBookingInventory).toHaveBeenCalledBefore(mocks.findBookingConflicts);
    expect(mocks.findBookingConflicts).toHaveBeenCalledBefore(mocks.updateBooking);
  });

  it("rejects a changed row even on a nonblocking edit", async () => {
    mocks.lockCurrentBooking.mockResolvedValue(null);
    await expect(mutateBookingState({ ...hold, bookingId: 42, status: "Inquiry" }, user, { expectedRevision: 1 }))
      .rejects.toBeInstanceOf(StaleBookingError);
    expect(mocks.updateBooking).not.toHaveBeenCalled();
    expect(mocks.lockBookingInventory).not.toHaveBeenCalled();
  });

  it("requires occupied periods on every blocking create and promotion", async () => {
    const emptyEvent = { ...hold, bookingType: "Event" as const };
    const event = {
      eventName: "Reception", eventId: 1, startDateTime: hold.startDateTime!, endDateTime: hold.endDateTime!,
      properties: [Property.Castle], notes: "", costs: [], finalCost: 0, numberOfGuests: 2,
      valetService: false, djService: false, kitchenService: false, overNightStay: false,
      overNightGuests: 0, markForDeletion: false,
    };
    mocks.lockCurrentBooking.mockResolvedValue({ ...emptyEvent, bookingId: 42, status: "Inquiry" });
    for (const candidate of [
      { ...hold, properties: [] },
      emptyEvent,
      { ...emptyEvent, events: [{ ...event, markForDeletion: true }] },
      { ...emptyEvent, events: [event, { ...event, eventId: 2, properties: [] }] },
    ]) {
      await expect(createPreconfirmedInTransaction(db, candidate, user)).rejects.toBeInstanceOf(InvalidBookingError);
      await expect(mutateBookingState(candidate, user)).rejects.toBeInstanceOf(InvalidBookingError);
      await expect(mutateBookingState(
        { ...candidate, status: "Confirmed", bookingId: 42 }, user, { expectedRevision: 1 },
      )).rejects.toBeInstanceOf(InvalidBookingError);
    }
    expect(mocks.createBooking).not.toHaveBeenCalled();
    expect(mocks.updateBooking).not.toHaveBeenCalled();
    expect(mocks.lockBookingInventory).not.toHaveBeenCalled();
    for (const status of ["Inquiry", "Quotation"] as const) {
      await expect(mutateBookingState({ ...emptyEvent, status }, user)).resolves.toMatchObject({ bookingId: 42 });
    }
  });

  it("keeps the caller's transaction and does not replace payments on release", async () => {
    const created = await createPreconfirmedInTransaction(db, hold, user);
    expect(created.bookingId).toBe(42);
    const released = await releasePreconfirmedInTransaction(db, 42, 1, user);
    expect(mocks.appendHoldRelease).toHaveBeenCalledWith(db, 42, {
      status: "Inquiry", updatedBy: { id: user.id, name: user.displayName }, updatedDateTime: expect.any(String),
    });
    expect(released.calendarSync?.previousBooking?.status).toBe("Preconfirmed");
    expect(released.calendarSync?.desiredBooking?.status).toBe("Inquiry");
    expect(mocks.updateBooking).not.toHaveBeenCalled();
    expect(mocks.transactionQuery.mock.calls.map(([sql]) => sql)).toEqual([
      "SAVEPOINT booking_mutation", "RELEASE SAVEPOINT booking_mutation",
      "SAVEPOINT booking_mutation", "RELEASE SAVEPOINT booking_mutation",
    ]);
  });

  it.each(["Confirmed", "Inquiry", "Quotation"])("cannot release %s", async status => {
    mocks.lockCurrentBooking.mockResolvedValue({ ...hold, status });
    await expect(releasePreconfirmedInTransaction(db, 42, 2, user)).rejects.toBeInstanceOf(StaleBookingError);
    expect(mocks.appendHoldRelease).not.toHaveBeenCalled();
    expect(mocks.transactionQuery).toHaveBeenCalledWith("ROLLBACK TO SAVEPOINT booking_mutation");
  });

  it("permits only new, blocking holds through the caller-owned create operation", async () => {
    for (const candidate of [confirmedStay(), { ...hold, bookingId: 42 }, { ...hold, properties: [] }]) {
      await expect(createPreconfirmedInTransaction(db, candidate, user)).rejects.toBeInstanceOf(InvalidBookingError);
    }
    expect(mocks.createBooking).not.toHaveBeenCalled();
  });
});
