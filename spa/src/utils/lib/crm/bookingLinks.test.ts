import { expect, it } from "vitest";
import { mismatch, parseBookingCommand, type Reservation } from "./bookingLinks";

const contact = { name: "Meera Iyer", phone: "+919000000103" };
const reception = {
  id: crypto.randomUUID(),
  day: "2027-02-12",
  start: "00:00:00",
  end: "02:00:00",
  venues: ["Blue House"],
};
const booking: Reservation = {
  id: "501",
  name: "Meera IYER",
  phone: "9000000103",
  status: "preconfirmed",
  periods: [
    {
      name: "Reception",
      start: "2027-02-11T18:30:00Z",
      end: "2027-02-11T20:30:00Z",
      properties: ["Bluehouse"],
    },
    {
      name: "Wedding",
      start: "2027-02-13T18:30:00Z",
      end: "2027-02-13T20:30:00Z",
      properties: ["Glasshouse"],
    },
  ],
};

it("matches the same customer and each actual venue period across India midnight", () => {
  const check = (change: Partial<typeof reception>) =>
    mismatch(booking, [contact], [{ ...reception, ...change }]);
  expect(check({})).toBeNull();
  expect(check({ day: "2027-02-13" })).toBe("schedule");
  expect(check({ venues: ["Glass House"] })).toBe("schedule");
  expect(check({ venues: ["Annex"] })).toBe("schedule");
  expect(check({ end: "03:00:00" })).toBe("schedule");
  expect(check({ day: "2027-02-14", venues: ["Glass House"] })).toBeNull();
  expect(
    mismatch(
      booking,
      [
        { ...contact, name: "Rohan" },
        { ...contact, phone: "+919000000101" },
      ],
      [reception],
    ),
  ).toBe("customer");
  expect(mismatch({ ...booking, status: "cancelled" }, [contact], [reception])).toBe("ineligible");
});

it("accepts only distinct stable ids and a decimal Booking ID with no client-supplied authority", () => {
  const command = {
    action: "preview",
    event_id: crypto.randomUUID(),
    revision: 1,
    booking_id: "9223372036854775807",
    functions: [reception.id],
  };
  expect(parseBookingCommand(command)).toEqual(command);
  for (const invalid of [
    { booking_id: "9223372036854775808" },
    { booking_id: "01" },
    { booking_id: 1 },
    { booking_id: "1e3" },
    { functions: [] },
    { functions: [reception.id, reception.id] },
    { status: "confirmed" },
    { action: "link" },
    { actor: crypto.randomUUID() },
  ])
    expect(() => parseBookingCommand({ ...command, ...invalid })).toThrow();
});

it("requires a reviewed snapshot for retirement, reopening and final conversion", () => {
  const base = { event_id: crypto.randomUUID(), revision: 2, request_id: crypto.randomUUID() };
  for (const command of [
    { ...base, action: "release", booking_id: "42" },
    { ...base, action: "convert" },
  ]) {
    expect(() => parseBookingCommand(command)).toThrow();
    expect(() => parseBookingCommand({ ...command, review: "a".repeat(64) })).not.toThrow();
  }
  expect(() =>
    parseBookingCommand({
      ...base,
      action: "reopen",
      owner: crypto.randomUUID(),
      item: {
        assignee_staff_id: crypto.randomUUID(),
        recipient_contact_id: crypto.randomUUID(),
        action: "call",
        due_at: "2027-01-10T09:00:00Z",
      },
    }),
  ).toThrow();
});

it("requires the overnight interval to fit a single hold with explicit instants", () => {
  const item = { ...reception, day: "2027-02-11", start: "23:30:00", venues: [] };
  const held = { ...booking, periods: [{ ...booking.periods[0], start: "2027-02-11T18:00:00Z" }] };
  expect(mismatch(held, [contact], [item])).toBeNull();
  expect(mismatch(held, [contact], [{ ...item, end: "02:01:00" }])).toBe("schedule");
  expect(mismatch(held, [contact], [{ ...item, day: null }])).toBe("schedule");
  held.periods[0].start = "2027-02-11T18:00:00";
  expect(mismatch(held, [contact], [item])).toBe("schedule");
});
