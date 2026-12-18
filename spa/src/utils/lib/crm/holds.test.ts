import { expect, it } from "vitest";
import type { Availability, Link, Reservation } from "./bookingLinks";
import { parseReservationCommand } from "./holds";
import {
  completeFunction,
  holdActions,
  holdPeriod,
  linkedSchedule,
  preconfirmedForm,
  releasePeriods,
  type ScheduledFunction,
} from "./holdReview.server";

const event_id = crypto.randomUUID();
const wedding: ScheduledFunction = {
  id: crypto.randomUUID(),
  day: "2027-02-12",
  start: "10:00:00",
  end: "16:00:00",
  venues: ["Blue House"],
  name: "Wedding",
  guests: 250,
};
const reception: ScheduledFunction = {
  id: crypto.randomUUID(),
  day: "2027-02-13",
  start: "18:00",
  end: "22:00",
  venues: ["Glass House"],
  name: "Reception",
  guests: 180,
};
const functions = [wedding, reception];
const client = { name: "Demo Customer", phone: "+12025550182" };
const selection = { event_id, revision: 1, function_id: wedding.id };
const consent = { request_id: crypto.randomUUID(), proof: "a".repeat(64) };
const command = { action: "hold", ...selection, ...consent, fill: {} };

it("accepts only reviewed commands and checks the exact decision on recovery", () => {
  expect(parseReservationCommand(command)).toEqual(command);
  const recover = { action: "reconcile", decision: command };
  expect(parseReservationCommand(recover)).toEqual(recover);
  const release = { ...selection, action: "release_hold", ...consent };
  expect(parseReservationCommand(release)).toEqual(release);
  for (const input of [
    { ...release, booking_id: "7" },
    { ...release, status: "preconfirmed" },
    { ...release, proof: "" },
    { ...command, client },
    { ...command, revision: "1" },
    { ...command, request_id: undefined },
    { ...command, actor: crypto.randomUUID() },
    { ...recover, decision: { action: "review_release", ...selection } },
    { ...recover, actionIfMissing: "hold" },
    { ...recover, decision: recover },
    ...["link", "convert", "preview", "release"].map((action) => ({ ...release, action })),
  ])
    expect(() => parseReservationCommand(input)).toThrow("invalid_input");
});

it("keeps historical receipt shapes but fills only a missing guest count on a saved slot", () => {
  const missing = { ...wedding, day: null, start: null, end: null, guests: null, venues: [] };
  const fill = {
    event_date: "2027-02-12",
    start_time: "10:00:00",
    end_time: "16:00:00",
    guest_count: 0,
    venues: ["Glass House", "Blue House"],
  };
  const reviewed = parseReservationCommand({ ...command, fill });
  if (reviewed.action !== "hold") throw Error("Wrong command");
  expect(reviewed.fill).toEqual({
    ...fill, start_time: "10:00", end_time: "16:00", venues: ["Blue House", "Glass House"]
  });
  expect(completeFunction(missing, reviewed.fill)).toBeNull();
  expect(completeFunction({ ...wedding, guests: null }, { guest_count: 0 })).toEqual({ ...wedding, guests: 0 });
  for (const [key, value] of Object.entries(reviewed.fill)) {
    expect(completeFunction(wedding, { [key]: value })).toBeNull();
    const { [key as keyof typeof fill]: _, ...rest } = reviewed.fill;
    expect(completeFunction(missing, rest)).toBeNull();
  }
  for (const bad of [
    { event_date: "2027-02-29" },
    { start_time: "24:10" },
    { end_time: "" },
    { guest_count: -1 },
    { guest_count: null },
    { guest_count: "0" },
    { guest_count: 1.5 },
    { venues: ["Castle"] },
    { venues: ["Blue House", "Blue House"] },
    { notes: "overwrite" },
  ])
    expect(() => parseReservationCommand({ ...command, fill: bad })).toThrow("invalid_input");
});

it("creates one unpriced Event for the exact reviewed slot without copying private CRM fields", () => {
  const item = { ...wedding, venues: ["Blue House", "Meadow Lane"], guests: 0, notes: "Private lead" };
  const period = holdPeriod(item)!;
  const booking = preconfirmedForm(period, client);
  expect(booking).toMatchObject({
    bookingType: "Event",
    status: "Preconfirmed",
    client,
    numberOfEvents: 1,
    numberOfGuests: 0,
    properties: ["Bluehouse", "Meadow Lane"],
    notes: "",
    payments: [],
    totalCost: 0,
    startDateTime: "2027-02-12T04:30:00.000Z",
    endDateTime: "2027-02-12T10:30:00.000Z",
    events: [
      {
        eventName: wedding.name,
        properties: ["Bluehouse", "Meadow Lane"],
        numberOfGuests: 0,
        startDateTime: period.start,
        endDateTime: period.end,
        costs: [],
        notes: "",
      },
    ],
  });
  expect(booking).not.toHaveProperty("bookingId");
  expect(JSON.stringify([period, booking])).not.toContain("Private lead");
  expect(holdPeriod({ ...item, guests: null })).toBeNull();
  expect(holdPeriod({ ...item, end: item.start })).toBeNull();
  expect(holdPeriod({ ...item, end: "02:00" })).toBeNull();
});

const booking: Reservation = {
  inventory: "verified",
  id: "7",
  revision: 3,
  ...client,
  status: "preconfirmed",
  periods: functions.map((item) => {
    const { start, end } = holdPeriod(item)!;
    return { start, end, properties: [item.venues[0].replace(" ", "")] };
  }),
};
const ids = functions.map((item) => item.id);
const link: Link = {
  id: booking.id,
  current: ids,
  covered: ids,
  functions: ids,
  booking,
  names: {},
  verified_status: "preconfirmed",
  retired: false,
};
const availability: Availability = Object.fromEntries(
  functions.map((item, i) => [
    item.id,
    {
      [item.venues[0]]: {
        kind: "held_here",
        holder: "Demo Rep",
        start: booking.periods[i].start,
        end: booking.periods[i].end,
      },
    },
  ]),
);

it("uses a single unambiguous linked period without guessing older missing answers", () => {
  const partial = { ...wedding, venues: [], start: null, end: null, guests: null };
  const actual = linkedSchedule(partial, [link]);
  expect(actual.linkedPeriod).toEqual({ ...availabilityPeriod(), guests: null, venues: ["Blue House"] });
  expect(releasePeriods(link, [actual, reception], availability)?.length).toBe(2);
  expect(partial.venues).toEqual([]);
  for (const links of [
    [],
    [{ ...link, covered: [] }],
    [link, link],
    [{ ...link, booking: { ...booking, periods: [...booking.periods, booking.periods[0]] } }],
    [
      {
        ...link,
        booking: {
          ...booking,
          periods: [{ ...booking.periods[0], properties: ["Glasshouse", "Bluehouse"] }],
        },
      },
    ],
  ])
    expect(linkedSchedule(partial, links).linkedPeriod).toBeUndefined();
  function availabilityPeriod() {
    const { start, end } = booking.periods[0];
    return { start, end };
  }
});

it("does not release an extra day merely because the requested function fits inside it", () => {
  const extended = { ...booking.periods[0], end: "2027-02-13T10:30:00Z" };
  const changed = { ...link, booking: { ...booking, periods: [extended, booking.periods[1]] } };
  expect(
    releasePeriods(changed, functions, {
      ...availability,
      [wedding.id]: {
        "Blue House": { kind: "held_here", holder: "Demo Rep", start: extended.start, end: extended.end },
      },
    }),
  ).toBeNull();
});

function reviewSharedHold(items: ScheduledFunction[], end: string) {
  const start = "2027-02-11T18:30:00.000Z";
  const period = { start, end, properties: ["Bluehouse", "Glasshouse"] };
  const shared = { ...link, booking: { ...booking, periods: [period] } };
  const slot = { kind: "held_here", holder: "Demo Rep", start, end } as const;
  const slots: Availability = {};
  for (const item of items) {
    slots[item.id] = Object.fromEntries(item.venues.map((venue) => [venue, slot]));
  }
  return {
    periods: releasePeriods(shared, items, slots),
    actions: holdActions("converted", items, [shared], slots),
  };
}

it("cannot release both venues for both days with only Friday at Blue and Saturday at Glass", () => {
  expect(reviewSharedHold(functions, "2027-02-13T18:30:00.000Z")).toEqual({ periods: null, actions: {} });
});

it("allows both venues on both days up to, but excluding, midnight in India", () => {
  const venues = ["Blue House", "Glass House"];
  const bothDays = functions.map((item) => ({ ...item, venues }));
  const end = "2027-02-13T18:30:00.000Z";
  expect(reviewSharedHold(bothDays, end)).toMatchObject({
    periods: [{ end, venues, functions: [{ id: wedding.id }, { id: reception.id }] }],
    actions: { [wedding.id]: "release_hold", [reception.id]: "release_hold" },
  });
  expect(reviewSharedHold(bothDays, "2027-02-13T18:30:00.001Z")).toEqual({ periods: null, actions: {} });
});

it("reviews every date and function of a shared hold, including an earlier or later actual boundary", () => {
  expect(releasePeriods(link, functions, availability)).toEqual(functions.map(holdPeriod));
  expect(holdActions("converted", functions, [link], availability)).toEqual({
    [wedding.id]: "release_hold",
    [reception.id]: "release_hold",
  });
  const start = "2027-02-12T03:00:00.000Z";
  const expanded = { ...booking, periods: [{ ...booking.periods[0], start }, booking.periods[1]] };
  const actual: Availability = {
    ...availability,
    [wedding.id]: {
      "Blue House": { kind: "held_here", holder: null, start, end: expanded.periods[0].end },
    },
  };
  expect(releasePeriods({ ...link, booking: expanded }, functions, actual)?.[0].start).toBe(start);
});

it("cannot release hidden, unrelated, changed, partially mapped or confirmed inventory", () => {
  const [first] = booking.periods;
  for (const change of [
    { booking: null },
    { covered: ids.slice(1) },
    { current: ids.slice(1) },
    { booking: { ...booking, revision: undefined } },
    { booking: { ...booking, status: "confirmed" } },
    { booking: { ...booking, periods: [...booking.periods, first] } },
    {
      booking: {
        ...booking,
        periods: [{ ...first, properties: ["Bluehouse", "Castle"] }, booking.periods[1]],
      },
    },
    { booking: { ...booking, periods: [{ ...first, end: "2027-02-12T12:00Z" }, booking.periods[1]] } },
  ])
    expect(releasePeriods({ ...link, ...change }, functions, availability)).toBeNull();
  expect(releasePeriods(link, functions, null)).toBeNull();
  expect(releasePeriods(link, functions, { ...availability, [reception.id]: {} })).toBeNull();
  expect(holdActions("new_inquiry", functions, [], availability)).toEqual({});
});

it("requires all requested venues, an open inquiry and a successful read before a hold", () => {
  const item = { ...wedding, venues: ["Blue House", "Glass House"] };
  const free = { kind: "available" } as const;
  const slots = { [item.id]: { "Blue House": free, "Glass House": free } };
  expect(holdActions("quote_sent", [item], [], slots)).toEqual({ [item.id]: "hold" });
  for (const status of ["lost", "converted"]) expect(holdActions(status, [item], [], slots)).toEqual({});
  for (const data of [null, {}, { [item.id]: { "Blue House": free } }, availability])
    expect(holdActions("new_inquiry", [item], [], data)).toEqual({});
  expect(holdActions("new_inquiry", [item], [link], slots)).toEqual({});
  for (const change of [{ day: null }, { start: null }, { end: null }, { venues: [] }, { end: "02:00" }]) {
    expect(holdActions("new_inquiry", [{ ...item, ...change }], [], slots)).toEqual({});
  }
});

it("never offers a partial hold or completion for a function requesting Daffodil", () => {
  const slots = {
    [wedding.id]: {
      "Blue House": { kind: "available" },
      Daffodil: { kind: "unsupported" },
    },
  } as const;
  for (const venues of [["Daffodil"], ["Blue House", "Daffodil"]]) {
    const item = { ...wedding, venues };
    expect(holdActions("new_inquiry", [item], [], slots)).toEqual({});
    expect(holdActions("new_inquiry", [{ ...item, day: null }], [], {})).toEqual({});
  }
});
