import { expect, it, vi } from "vitest";
import type { QueryExecutor } from "../helper";
import type { Link, RequestedFunction } from "./bookingLinks";
import { readAvailability } from "./availability.server";

const slot: RequestedFunction = {
  id: "wedding",
  venues: ["Blue House"],
  day: "2027-02-12",
  start: "10:00:00",
  end: "16:00:00",
};
const start = new Date("2027-02-12T04:30:00Z");
const end = new Date("2027-02-12T10:30:00Z");
const calendar = { id: "71", other: false, check_in: start, check_out: end };
const conflict = { ...calendar, start, end, property: "bluehouse", status: "preconfirmed" };
const period = { properties: ["Bluehouse"], start: start.toISOString(), end: end.toISOString() };
const booking = {
  id: "71",
  periods: [period],
  holder: "Demo Rep",
  status: "preconfirmed",
  saved_status: "preconfirmed",
};
const linked: Link = {
  id: booking.id,
  current: [slot.id],
  covered: [slot.id],
  verified_status: "preconfirmed",
  names: { wedding: "Wedding" },
  functions: [slot.id],
  retired: false,
  booking: { ...booking, name: "Private client", phone: "Private phone" },
};
const info = { bookingId: "71", holder: booking.holder, start: period.start, end: period.end };

it("blocks a release when unexpected inventory exists outside the displayed time", async () => {
  const db = fixture([conflict], [booking]);
  const uncertain: Link = { ...linked, booking: { ...linked.booking!, inventory: "uncertain" } };
  expect(await db.read([slot], [uncertain])).toEqual({ wedding: { "Blue House": { kind: "review" } } });
});

function fixture(rows: object[], visible: object[], fail?: string) {
  const statements: string[] = [];
  let request: object[] = [];
  const db: QueryExecutor = {
    async query(sql, values) {
      statements.push(sql);
      if (fail && sql.includes(fail))
        throw Object.assign(Error("Private customer details"), {
          code: fail === "current_data" ? "42501" : "unsafe diagnostic string",
        });
      if (sql.includes("find_booking_conflicts")) {
        request = JSON.parse(values![0]);
        return { rows };
      }
      if (sql.includes("current_data")) {
        expect(statements.at(-2)).toBe("set local role authenticated");
        return { rows: visible };
      }
      return { rows: [] };
    },
  };
  return {
    read: (items = [slot], links: Link[] = []) => readAvailability(db, "event", items, links),
    request: () => request,
    statements,
  };
}

it("checks complete India-local slots by persistent function and venue, without default dates", async () => {
  const db = fixture([], []);
  const result = await db.read([
    { ...slot, venues: ["Blue House", "Annex", "Villa Armati", "Daffodil"] },
    { ...slot, id: "midnight", start: "00:00", end: "00:30" },
    { ...slot, id: "missing-start", start: null },
    { ...slot, id: "missing-end", end: null },
    { ...slot, id: "missing-day", day: null },
    { ...slot, id: "ambiguous", end: slot.start },
    { ...slot, id: "overnight", start: "22:00", end: "02:00" },
    { ...slot, id: "bad-time", start: "25:00" },
    { ...slot, id: "bad-day", day: "2027-02-29" },
  ]);
  expect(result).toEqual({
    wedding: {
      "Blue House": { kind: "available" },
      Annex: { kind: "unsupported" },
      Daffodil: { kind: "unsupported" },
      "Villa Armati": { kind: "available" },
    },
    midnight: { "Blue House": { kind: "available" } },
  });
  expect(db.request()).toHaveLength(3);
  expect(db.request()[0]).toMatchObject({
    property: "bluehouse",
    startsAt: period.start,
    endsAt: period.end,
  });
  expect(db.request()[1]).toMatchObject({ property: "villaarmati" });
  expect(db.request()[2]).toMatchObject({
    startsAt: "2027-02-11T18:30:00.000Z",
    endsAt: "2027-02-11T19:00:00.000Z",
  });
  const unknown = fixture([], []);
  expect(await unknown.read([{ ...slot, venues: ["Annex"] }])).toEqual({
    wedding: { Annex: { kind: "unsupported" } },
  });
  expect(unknown.statements).toEqual([]);
});

it("allows adjacency and never claims a hold from a matching period or a sibling link", async () => {
  const result = await fixture([conflict], [booking]).read(
    [
      slot,
      { ...slot, id: "sibling", start: "15:59", end: "23:00", venues: ["Glass House", "Blue House"] },
      { ...slot, id: "before", start: "09:00", end: "10:00" },
      { ...slot, id: "after", start: "16:00", end: "18:00" },
    ],
    [linked],
  );
  expect(result).toEqual({
    wedding: { "Blue House": { kind: "held_here", ...info } },
    sibling: { "Blue House": { kind: "held", ...info }, "Glass House": { kind: "available" } },
    before: { "Blue House": { kind: "available" } },
    after: { "Blue House": { kind: "available" } },
  });
  expect(JSON.stringify(result)).not.toContain("Private");
});

it("shows other-event ownership only with an active association and keeps external holds anonymous", async () => {
  const db = fixture([{ ...conflict, other: true }], [booking]);
  expect(await db.read()).toEqual({ wedding: { "Blue House": { kind: "held_elsewhere", ...info } } });
  const unlinked = fixture([conflict], [{ ...booking, holder: "Anonymous" }]);
  expect(await unlinked.read()).toEqual({
    wedding: { "Blue House": { ...info, holder: null, kind: "held" } },
  });
  const confirmed = fixture(
    [{ ...conflict, status: "confirmed" }],
    [{ ...booking, status: "confirmed", saved_status: "confirmed" }],
  );
  expect(await confirmed.read()).toEqual({ wedding: { "Blue House": { kind: "booked", bookingId: "71" } } });
});

it("withholds availability on missing backfill, stale status, invalid or conflicting periods and stale links", async () => {
  const cases = [
    fixture([calendar], [booking]),
    fixture([conflict], [{ ...booking, periods: [] }]),
    fixture([conflict], [{ ...booking, status: "confirmed" }]),
    fixture([conflict], [{ ...booking, saved_status: "confirmed" }]),
    fixture([conflict], [{ ...booking, periods: [{ ...period, start: "2027-02-12T04:30:00" }] }]),
    fixture([conflict], [{ ...booking, periods: [{ ...period, properties: ["Annex"] }] }]),
    fixture([conflict], [{ ...booking, periods: [{ ...period, end: "2027-02-12T09:30:00Z" }] }]),
    fixture([conflict, { ...conflict, id: "72" }], [booking, { ...booking, id: "72" }]),
  ];
  const review = { wedding: { "Blue House": { kind: "review" } } };
  for (const db of cases) expect(await db.read()).toEqual(review);
  expect(await fixture([], []).read([slot], [linked])).toEqual(review);
  expect(await fixture([conflict], [booking]).read([slot], [{ ...linked, covered: [] }])).toEqual(review);
  expect(await fixture([conflict], [booking]).read([slot], [{ ...linked, id: "33" }])).toEqual(review);
  expect(await fixture([{ ...conflict, other: true }], [booking]).read([slot], [linked])).toEqual(review);
  // Booking shortened the interval after the signed coverage projection.
  const earlier = new Date("2027-02-12T09:30:00Z");
  const shortened = fixture(
    [{ ...conflict, end: earlier }],
    [{ ...booking, periods: [{ ...period, end: earlier.toISOString() }] }],
  );
  expect(await shortened.read([slot], [linked])).toEqual(review);
});

it("normalizes duplicate venue labels once within a period, without merging different periods", async () => {
  const repeated = { ...booking, periods: [{ ...period, properties: ["Bluehouse", "Blue House"] }] };
  expect(await fixture([conflict], [repeated]).read([slot], [linked])).toEqual({
    wedding: { "Blue House": { kind: "held_here", ...info } },
  });
  const duplicate = { ...booking, periods: [period, period] };
  expect(await fixture([conflict], [duplicate]).read()).toEqual({
    wedding: { "Blue House": { kind: "review" } },
  });
});

it("fails closed only where a malformed calendar record could overlap", async () => {
  const items = [slot, { ...slot, id: "later", day: "2027-02-14" }];
  const unusable = { ...booking, periods: [] };
  const review = { "Blue House": { kind: "review" } };
  expect(await fixture([calendar], [unusable]).read(items)).toEqual({
    wedding: review,
    later: { "Blue House": { kind: "available" } },
  });
  // Neither a usable interval nor any snapshot dates establish an upper bound.
  for (const change of [{ check_in: null }, { check_out: null }, { check_out: start }]) {
    expect(await fixture([{ ...calendar, ...change }], [unusable]).read(items)).toEqual({
      wedding: review,
      later: review,
    });
  }
  expect(await fixture([{ ...conflict, check_out: null }], [booking]).read(items)).toEqual({
    wedding: { "Blue House": { kind: "held", ...info } },
    later: { "Blue House": { kind: "available" } },
  });
});

it("fails closed on hidden rows or a failed query and restores the transaction for existing coverage", async () => {
  expect(await fixture([conflict], []).read()).toBeNull();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const fail of ["current_data", "find_booking_conflicts"]) {
      const db = fixture([conflict], [booking], fail);
      expect(await db.read()).toBeNull();
      expect(db.statements.slice(-2)).toEqual([
        "rollback to savepoint crm_availability",
        "release savepoint crm_availability",
      ]);
    }
    expect(log.mock.calls).toEqual([
      ["CRM Booking availability check failed", { code: "42501" }],
      ["CRM Booking availability check failed", { code: "unknown" }],
    ]);
  } finally {
    log.mockRestore();
  }
});
