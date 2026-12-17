import { expect, it } from "vitest";
import { isBookingId, mismatch, type Reservation } from "./bookingLinks";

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

it("only links to valid protected Booking record IDs", () => {
  for (const value of ["1", "9223372036854775807"]) expect(isBookingId(value)).toBe(true);
  for (const value of [
    "",
    "0",
    "04",
    "-4",
    "+4",
    "4.0",
    "4e1",
    "4\n5",
    "9223372036854775808",
    "/protected/booking/4",
    4,
    null,
  ])
    expect(isBookingId(value)).toBe(false);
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
