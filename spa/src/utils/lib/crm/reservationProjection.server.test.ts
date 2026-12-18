import { expect, it, vi } from "vitest";
import type { QueryExecutor } from "../helper";
import type { EventState, Coverage } from "./bookingCoverage.server";
import { ended, type Link } from "./bookingLinks";
import { bookingSummary, projectBookings } from "./reservationProjection.server";

function link(id: string, status: string, ...current: string[]): Link {
  return {
    id,
    verified_status: "preconfirmed",
    last_status: status,
    functions: current,
    current,
    covered: current,
    retired: false,
    names: {},
    booking: {
      id,
      status,
      inventory: status === "cancelled" ? "ended" : "verified",
      name: "",
      phone: "",
      periods: [],
    },
  };
}
const held = link("1", "preconfirmed", "wedding", "lunch");
const confirmed = link("2", "confirmed", "dinner");
const cancelled = link("2", "cancelled", "dinner");
const missing = { ...confirmed, booking: null };
const event: EventState = {
  actor: "reader",
  revision: 4,
  stage: "quote_sent",
  booking_stage: "confirmed",
  held_count: 2,
  confirmed_count: 1,
  fully_confirmed: false,
  booking_review: false,
};
function coverage(...links: Link[]): Coverage {
  const functions = ["wedding", "lunch", "dinner"].map((id) => ({
    id,
    name: id,
    event_id: "event",
    guests: null,
    day: null,
    start: null,
    end: null,
    venues: [],
  }));
  return {
    links,
    functions,
    contacts: [],
    review: "",
    covered: links.flatMap((link) => link.covered),
  };
}
it("counts every function of a shared reservation and closes only full confirmations", () => {
  expect(bookingSummary([held], 2)).toEqual({
    held: 2,
    confirmed: 0,
    stage: "pre_confirmed",
    full: false,
  });
  expect(bookingSummary([held, confirmed], 3)).toEqual({
    held: 2,
    confirmed: 1,
    stage: "confirmed",
    full: false,
  });
  expect(bookingSummary([confirmed], 3)).toEqual({
    held: 0,
    confirmed: 1,
    stage: "confirmed",
    full: false,
  });
  expect(bookingSummary([confirmed], 1)).toEqual({
    held: 0,
    confirmed: 1,
    stage: "confirmed",
    full: true,
  });
  expect(bookingSummary([held, cancelled], 3)).toEqual({
    held: 2,
    confirmed: 0,
    stage: "pre_confirmed",
    full: false,
  });
  expect(bookingSummary([cancelled], 3)).toEqual({
    held: 0,
    confirmed: 0,
    stage: null,
    full: false,
  });
});
it("marks incomplete or conflicting lookups for review without retiring links or changing counts", async () => {
  expect(ended(missing)).toBe(false);
  for (const links of [[missing], [confirmed, confirmed], [{ ...confirmed, covered: [] }], []]) {
    const db: QueryExecutor = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
    };
    await projectBookings(db, "event", event, coverage(...links));
    expect(db.query).toHaveBeenCalledOnce();
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining("set booking_review=true"), ["event", 5]);
    await projectBookings(db, "event", { ...event, booking_review: true }, coverage(...links));
    expect(db.query).toHaveBeenCalledOnce();
  }
});
it("records one transition when the final confirmation ends and leaves the other hold intact", async () => {
  const db: QueryExecutor = {
    query: vi.fn().mockResolvedValue({ rows: [{ function_id: "dinner" }] }),
  };
  await projectBookings(db, "event", event, coverage(held, confirmed));
  expect(db.query).not.toHaveBeenCalled();
  await projectBookings(db, "event", event, coverage(held, cancelled));
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("set retired_at"), [
    "event",
    "2",
    ["dinner"],
  ]);
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("set booking_stage"), [
    "event",
    "pre_confirmed",
    2,
    0,
    false,
    5,
    null,
  ]);
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("insert into public.crm_event_history"), [
    "event",
    null,
    "stage_changed",
    expect.objectContaining({
      source: "booking",
      previous_stage: "confirmed",
      stage: "pre_confirmed",
      retired_booking_ids: ["2"],
    }),
  ]);
});
it("restores the last manual stage without creating new work on cancellation", async () => {
  const db: QueryExecutor = {
    query: vi.fn().mockResolvedValue({ rows: [{ function_id: "dinner" }] }),
  };
  await projectBookings(db, "event", { ...event, held_count: 0 }, coverage(cancelled));
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("set booking_stage"), [
    "event",
    null,
    0,
    0,
    false,
    5,
    null,
  ]);
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("insert into public.crm_event_history"), [
    "event",
    null,
    "stage_changed",
    expect.objectContaining({
      previous_stage: "confirmed",
      stage: "quote_sent",
    }),
  ]);
  expect(db.query).toHaveBeenCalledTimes(5);
});

it("attributes an external confirmation to its Booking author, never to the rep refreshing", async () => {
  const db: QueryExecutor = {
    query: vi.fn(async (sql: string) => ({
      rows: sql.includes("from public.bookings") ? [{ id: "author" }] : [],
    })),
  };
  await projectBookings(
    db,
    "event",
    { ...event, booking_stage: "pre_confirmed", held_count: 3, confirmed_count: 0 },
    coverage(held, { ...confirmed, last_status: "preconfirmed" }),
  );
  for (const kind of ["booking_status_changed", "stage_changed"]) {
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining("insert into public.crm_event_history"), [
      "event",
      "author",
      kind,
      expect.objectContaining({ source: "booking", revision: 5 }),
    ]);
  }
});

it("keeps unverified coverage under review on a permitted metadata edit", async () => {
  const db: QueryExecutor = { query: vi.fn().mockResolvedValue({ rows: [] }) };
  await projectBookings(db, "event", event, coverage(held, missing), 5, "editor", [], true);
  expect(db.query).toHaveBeenCalledTimes(1);
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("booking_review=true"), ["event", 5]);
  await expect(projectBookings(db, "event", event, coverage(held, missing), 5, "editor"))
    .rejects.toMatchObject({ kind: "uncertain", code: "CR003" });
});
