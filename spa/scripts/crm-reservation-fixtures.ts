import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { mutateBookingState } from "../src/utils/lib/booking";
import type { BookingForm } from "../src/utils/lib/bookingType";
import { fetchLatestBooking } from "../src/utils/lib/db";
import { bookingLinks } from "../src/utils/lib/crm/bookingLinks.server";
import { reconcileBookings } from "../src/utils/lib/crm/reservationReconcile.server";
import { createEvent } from "./crm-legacy-fixture";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { functionChoices } from "../src/utils/lib/crm/functionChoices";
import type { MissingDetails } from "../src/utils/lib/crm/holds";
import type { FixtureSession } from "./crm-integration";
import { getEventWithHistory } from "./crm-record";

export function slots(first: string, second: string): CreateEvent["functions"] {
  return [
    {
      name: "Reception",
      event_date: first,
      start_time: "10:00",
      end_time: "16:00",
      guest_count: 120,
      choices: {
        ...functionChoices(),
        venues: ["Blue House"],
        stay_requested: "yes",
      },
    },
    {
      name: "Wedding",
      event_date: second,
      start_time: "14:00",
      end_time: "18:30",
      guest_count: 180,
      choices: { ...functionChoices(), venues: ["Glass House"] },
    },
  ];
}

export async function read(rep: FixtureSession, id: string) {
  const event = await getEventWithHistory(rep.client, id);
  assert(event);
  return event;
}
export type RecordWithHistory = Awaited<ReturnType<typeof read>>;
export async function refresh(rep: FixtureSession, id: string) {
  await reconcileBookings(rep.token, id);
  return read(rep, id);
}

export function assertBookingState(
  event: RecordWithHistory,
  stage: "pre_confirmed" | "confirmed" | "new_inquiry" | "quote_sent",
  expected: { held: number; confirmed: number; full?: boolean; review?: boolean },
) {
  assert.equal(event.stage, stage);
  assert.equal(event.booking_stage, stage === "pre_confirmed" || stage === "confirmed" ? stage : null);
  assert.equal(event.held_count, expected.held);
  assert.equal(event.confirmed_count, expected.confirmed);
  assert.equal(event.fully_confirmed, expected.full ?? false);
  assert.equal(event.booking_review, expected.review ?? false);
}

export async function inquiry(rep: FixtureSession, input: CreateEvent, functions: CreateEvent["functions"]) {
  const { event_id } = await createEvent(rep.token, { ...input, request_id: randomUUID(), functions });
  return read(rep, event_id);
}
export const target = ({ id, revision }: RecordWithHistory) => ({ event_id: id, revision });
export async function list(rep: FixtureSession, event: RecordWithHistory) {
  const data = await bookingLinks(rep.token, { ...target(event), action: "list" });
  assert("links" in data && data.availability && data.actions);
  return data;
}
export async function prepare(
  rep: FixtureSession,
  event: RecordWithHistory,
  index: number,
  fill: MissingDetails = {},
) {
  const fields = { ...target(event), function_id: event.functions[index].id, fill };
  const preview = await bookingLinks(rep.token, { ...fields, action: "review_hold" });
  assert("proof" in preview && preview.action === "hold");
  assert(!("paid" in preview));
  return {
    preview,
    command: { ...fields, action: "hold" as const, proof: preview.proof, request_id: randomUUID() },
  };
}
export async function release(rep: FixtureSession, event: RecordWithHistory, index: number) {
  const fields = { ...target(event), function_id: event.functions[index].id };
  const preview = await bookingLinks(rep.token, { ...fields, action: "review_release" });
  assert("proof" in preview && preview.action === "release_hold");
  return {
    preview,
    command: { ...fields, action: "release_hold" as const, proof: preview.proof, request_id: randomUUID() },
  };
}
export function actor(rep: FixtureSession) {
  assert(rep.staff);
  return { id: rep.staff.auth_user_id, displayName: rep.staff.display_name };
}
export async function bookingStatus(rep: FixtureSession, id: string, status: BookingForm["status"]) {
  const bookingId = Number(id);
  const { history, historyCount } = await fetchLatestBooking(bookingId);
  return mutateBookingState({ ...history[history.length - 1], bookingId, status }, actor(rep), {
    expectedRevision: historyCount,
  });
}
export async function bookingSnapshot(db: Client, ids: string[]) {
  return (await db.query("select * from public.bookings where id=any($1) order by id", [ids])).rows;
}

// Fixture for mappings created before this flow, including missing historical
// reservations. No Booking storage is written by this helper.
export async function legacyLink(
  db: Client,
  rep: FixtureSession,
  event: RecordWithHistory,
  bookingId: string,
  indexes: number[],
) {
  assert(rep.staff);
  await db.query(
    `insert into crm_private.booking_references
   (booking_id,event_id,verified_status,verified_by,details_hash,previous_stage,revision)
   values ($1,$2,'preconfirmed',$3,'synthetic', $4,$5)`,
    [bookingId, event.id, rep.staff.id, event.stage, event.revision],
  );
  for (const index of indexes) {
    const { id, name } = event.functions[index];
    await db.query(
      `insert into crm_private.booking_coverage(event_id,booking_id,function_id,function_name)
      values ($1,$2,$3,$4)`,
      [event.id, bookingId, id, name],
    );
  }
}
