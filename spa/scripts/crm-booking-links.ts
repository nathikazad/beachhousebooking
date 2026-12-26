import { functionDraft, functionInput } from "../src/utils/lib/crm/functions";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";

import { changeOpenStage } from "../src/utils/lib/crm/openStage.server";
import { markEventLost } from "../src/utils/lib/crm/outcomes.server";
import { reconcileBookings } from "../src/utils/lib/crm/reservationReconcile.server";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { saveQuote } from "../src/utils/lib/crm/quotes.server";
import { changeAppointment } from "../src/utils/lib/crm/appointments.server";
import { readAppointments } from "../src/utils/lib/crm/appointments";
import { changeContact } from "../src/utils/lib/crm/contacts.server";

import { staffFixtures } from "./crm-fixtures";
import { login, type FixtureSession } from "./crm-integration";
import { getEventWithHistory as getEvent } from "./crm-record";
import { createEvent } from "./crm-legacy-fixture";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { bookingLinks } from "../src/utils/lib/crm/bookingLinks.server";

import { changeFunction } from "../src/utils/lib/crm/functions.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { filterEvents, noFilters } from "../src/utils/lib/crm/eventFilters";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";

import {
  bookingSnapshot,
  bookingStatus,
  inquiry,
  list as coverage,
  assertBookingState,
  refresh,
  prepare as reviewHold,
  read as current,
  release,
  slots,
  target,
} from "./crm-reservation-fixtures";
import { verifyLegacyReservations, verifyFullRelease, verifyFunctionRemoval } from "./crm-reservation-review";
import { verifyReservationRaces, waitForWriters } from "./crm-reservation-races";

// Use only the disposable test database. Each journey owns its dates so
// appointment and coverage checks can compare unrelated reservations too.
export async function verifyBookingLinks(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
) {
  assert(a.staff && b.staff);
  const functions = slots("2031-02-12", "2031-02-14");
  const first = await inquiry(a, input, functions);
  const id = first.id;
  const read = () => current(a, id);
  const [r, w] = first.functions.map((f) => f.id);
  const list = async (revision: number) => {
    const event = await read();
    assert.equal(event.revision, revision);
    return coverage(a, event);
  };
  const second = await inquiry(a, input, functions);
  const field = { ...target(first), function_id: r, fill: {}, action: "review_hold" };
  await assert.rejects(bookingLinks(outsider.token, field), { code: "42501" });
  await assert.rejects(bookingLinks(a.token, { ...field, function_id: second.functions[0].id }), {
    kind: "stale",
  });
  const { preview, command } = await reviewHold(a, first, 0);
  assert.equal(preview.customer, "Demo Bride");
  assert.deepEqual(preview.periods, [
    {
      start: "2031-02-12T04:30:00.000Z",
      end: "2031-02-12T10:30:00.000Z",
      venues: ["Blue House"],
      functions: [{ id: r, name: "Reception", guests: 120 }],
    },
  ]);
  const rotated = await login(staffFixtures[0].phone);
  assert.notEqual(rotated.token, a.token);
  await assert.rejects(bookingLinks(b.token, command), { kind: "changed" });
  await assert.rejects(bookingLinks(a.token, { ...command, proof: "0".repeat(64) }), { kind: "changed" });
  await assert.rejects(bookingLinks(outsider.token, command), { code: "42501" });
  const saved = await Promise.all([
    bookingLinks(rotated.token, command),
    bookingLinks(rotated.token, command),
  ]);
  assert.equal(saved.filter((x) => "replayed" in x && x.replayed).length, 1);
  await assert.rejects(bookingLinks(a.token, { ...command, function_id: w }), { kind: "stale" });
  assert.deepEqual(await bookingLinks(a.token, { action: "reconcile", decision: command }), {
    revision: 2,
    replayed: true,
  });
  const reception = (await list(2)).links[0].id;
  const [booked] = await bookingSnapshot(db, [reception]);
  assert.equal(booked.status, "preconfirmed");
  for (const rep of [a, b]) {
    const own = await coverage(rep, await read());
    const foreign = await coverage(rep, second);
    const expected: { bookingId: string; holder: string; start: string; end: string } = {
      bookingId: reception,
      holder: a.staff.display_name,
      start: preview.periods[0].start,
      end: preview.periods[0].end,
    };
    assert.deepEqual(own.availability?.[r]?.["Blue House"], { kind: "held_here", ...expected });
    assert.deepEqual(foreign.availability?.[second.functions[0].id]?.["Blue House"], {
      kind: "held_elsewhere",
      ...expected,
    });
    assert.deepEqual(foreign.links, []);
    await assert.rejects(release(rep, second, 0), { kind: "changed" });
    await assert.rejects(reviewHold(rep, second, 0), { kind: "conflict" });
  }
  const partial = await read();
  assertBookingState(partial, "pre_confirmed", { held: 1, confirmed: 0 });
  const firstChange = partial.history.filter((h) => h.kind === "stage_changed");
  assert.equal(firstChange.length, 1);
  assert.equal(firstChange[0].actor_staff_id, a.staff.id);
  assert(firstChange[0].occurred_at);
  const visible = async (stage: "pre_confirmed" | "confirmed" | "new_inquiry") =>
    filterEvents(await listTimeline(a.client, a.staff!.id), {
      ...noFilters,
      staff: [first.owner_staff_id],
      stage: [stage],
    }).matches.some((e) => e.id === id);
  assert(await visible("pre_confirmed"));
  assert(!(await visible("new_inquiry")));
  assert.deepEqual(partial.follow_ups, first.follow_ups);
  assert.deepEqual(partial.functions, first.functions);
  assert.equal(partial.functions[0].choices?.stay_requested, "yes");
  for (const operation of ["change_function", "change_function_with_choices"]) {
    await assert.rejects(
      asStaff(a.token, (db) =>
        db.query("select crm_private." + operation + "($1,2,'delete',$2,null)", [id, r]),
      ),
      { code: "23514" },
    );
  }
  await assert.rejects(
    changeFunction(a.token, {
      eventId: id,
      revision: 2,
      action: "edit",
      functionId: r,
      value: {
        ...functions[0],
        start_time: null,
        end_time: null,
        guest_count: null,
        notes: null,
        choices: { ...functions[0].choices, venues: ["Glass House"] },
      },
    }),
    { code: "23514" },
  );
  assert.deepEqual((await list(2)).covered, [r]);
  await assert.rejects(
    changeFunction(a.token, { eventId: id, revision: 2, action: "delete", functionId: r }),
    { code: "23514" },
  );
  await assert.rejects(
    changeFunction(a.token, {
      eventId: id,
      revision: 2,
      action: "edit",
      functionId: r,
      value: {
        ...functions[0],
        event_date: "2027-02-18",
        start_time: null,
        end_time: null,
        guest_count: null,
        notes: null,
      },
    }),
    { code: "23514" },
  );

  const { command: staleRelease } = await release(a, partial, 0);
  await bookingStatus(b, reception, "Confirmed");
  await assert.rejects(bookingLinks(a.token, staleRelease), { kind: "changed" });
  assert.equal((await list(2)).links[0].booking?.status, "confirmed");
  assert.deepEqual((await read()).history, partial.history);
  await assert.rejects(reconcileBookings(outsider.token, id), { code: "42501" });
  assert.deepEqual(await read(), partial);
  // Simultaneous refreshes by two reps must emit just one transition.
  await Promise.all([reconcileBookings(a.token, id), reconcileBookings(b.token, id)]);
  const confirmed = await read();
  assertBookingState(confirmed, "confirmed", { held: 0, confirmed: 1 });
  assert.deepEqual(confirmed.follow_ups, first.follow_ups);
  assert.equal(confirmed.revision, partial.revision + 1);
  const changes = confirmed.history.filter((h) => h.kind === "stage_changed");
  assert.equal(changes.length, 2);
  const transition = changes[1].details as { stage: string; source: string; bookings: unknown[] };
  assert.equal(transition.stage, "confirmed");
  assert.equal(transition.source, "booking");
  assert.deepEqual(transition.bookings, [{ booking_id: reception, status: "confirmed", function_ids: [r] }]);
  assert(await visible("confirmed"));
  assert(!(await visible("pre_confirmed")));
  assert.deepEqual((await coverage(a, confirmed)).actions, { [w]: "hold" });
  const { command: finalCommand } = await reviewHold(b, confirmed, 1);
  const { command: competing } = await reviewHold(a, confirmed, 1);
  const race = await Promise.allSettled([
    bookingLinks(b.token, finalCommand),
    bookingLinks(a.token, competing),
  ]);
  assert.equal(race.filter((result) => result.status === "fulfilled").length, 1);
  const loser = race.find((result) => result.status === "rejected");
  assert(loser?.status === "rejected" && loser.reason.kind === "stale");
  const mixed = await read();
  assertBookingState(mixed, "confirmed", { held: 1, confirmed: 1 });
  assert.deepEqual(mixed.functions, first.functions);
  assert.deepEqual(mixed.follow_ups, first.follow_ups);
  assert.deepEqual(
    mixed.history.filter((h) => h.kind === "stage_changed"),
    changes,
  );
  const verified = await coverage(b, mixed);
  assert.deepEqual(verified.actions, { [w]: "release_hold" });
  const wedding = verified.links[1].id;
  const promoted = await coverage(b, second);
  assert.deepEqual(promoted.availability?.[second.functions[0].id]?.["Blue House"], {
    kind: "booked",
    bookingId: reception,
  });
  await assert.rejects(release(a, mixed, 0), { kind: "changed" });

  // A cancellation reversed before refresh cannot retire a live link.
  await bookingStatus(b, wedding, "Inquiry");
  assert.deepEqual((await coverage(a, mixed)).covered, [r]);
  await bookingStatus(b, wedding, "Preconfirmed");
  assert.deepEqual(await refresh(a, id), mixed);
  const stillHeld = await bookingSnapshot(db, [wedding]);
  await bookingStatus(b, reception, "Inquiry");
  await reconcileBookings(a.token);
  const remaining = await read();
  assertBookingState(remaining, "pre_confirmed", { held: 1, confirmed: 0 });
  assert.deepEqual(remaining.follow_ups, first.follow_ups);
  assert.equal(remaining.owner_staff_id, first.owner_staff_id);
  assert.deepEqual(await bookingSnapshot(db, [wedding]), stillHeld);
  const review = await coverage(a, remaining);
  assert.deepEqual(review.covered, [w]);
  assert.deepEqual(
    review.links.map((link) => link.functions),
    [[r], [w]],
  );
  assert.deepEqual(review.actions, { [r]: "hold", [w]: "release_hold" });
  const before = await bookingSnapshot(db, [reception, wedding]);
  await bookingLinks(a.token, (await reviewHold(a, remaining, 0)).command);
  const replaced = await read();
  assertBookingState(replaced, "pre_confirmed", { held: 2, confirmed: 0 });
  assert.deepEqual(replaced.follow_ups, first.follow_ups);
  const rechecked = await coverage(a, replaced);
  assert.deepEqual(rechecked.covered.sort(), [r, w].sort());
  assert.deepEqual(
    rechecked.links.map((l) => l.retired),
    [true, false, false],
  );
  assert.notEqual(rechecked.links[2].id, reception);
  assert.deepEqual(await bookingSnapshot(db, [reception, wedding]), before);
  await verifyQuotedConfirmation(db, input, a, b);
  await verifyLoss(db, input, a, b);
  await verifyChangedContact(db, input, a, b, outsider);
  await verifyLegacyReservations(db, input, a, b, outsider);
  await verifyFullRelease(db, input, a, b, outsider);
  await verifyFunctionRemoval(db, input, a, b, outsider);
  await verifyReservationRaces(db, input, a, b);
  console.log(
    "Verified genuine hold, conflict, promotion, cancellation, automatic fallback, replacement and status history",
  );
}
// Exercise the actual stage writers and closure triggers together. The other
// event has the same staff and dates, so a broad close would fail this check.
async function verifyQuotedConfirmation(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
) {
  assert(a.staff && b.staff);
  const { event_id } = await createEvent(a.token, {
    ...input,
    functions: slots("2031-03-12", "2031-03-14"),
    request_id: randomUUID(),
  });
  const unrelated = (await inquiry(a, input, slots("2031-03-12", "2031-03-14"))).id;
  const read = async () => {
    const event = await getEvent(a.client, event_id);
    assert(event);
    return event;
  };
  const schedule = (id: string) =>
    changeAppointment(a.token, {
      event_id: id,
      operation: "schedule",
      scheduled_at: "2099-03-15T10:00:00+05:30",
      request_id: randomUUID(),
      note: "Meet at gate",
    });
  const appointment = await schedule(event_id);
  const other = await schedule(unrelated);
  const plans = (id = event_id) => readAppointments(a.client, id);
  const { versionId } = await saveQuote(a.token, {
    eventId: event_id, revision: (await read()).revision, request_id: randomUUID(), previous_version_id: null,
    title: "Valet and venue", amount_paise: 21000000, notes: null,
  });
  const initial = await read();
  const preview = { mode: "preview", eventId: event_id, versionId, revision: initial.revision };
  const offer = await recordSentQuote(a.token, preview);
  assert(offer.kind === "preview");
  const sent = { ...preview, mode: "confirm", fingerprint: offer.fingerprint, request_id: randomUUID() };
  await recordSentQuote(a.token, sent);
  const quoted = await read();
  const evidence = quoted.history.filter((row) => row.kind === "quote_sent");
  assert.equal(evidence.length, 1);
  assert(JSON.stringify(evidence).includes("Valet and venue"));
  const first = (await reviewHold(a, quoted, 0)).command;
  await bookingLinks(a.token, first);
  const partial = await read();
  assert.equal(quoted.stage, "quote_sent");
  assertBookingState(partial, "pre_confirmed", { held: 1, confirmed: 0 });
  assert.deepEqual(partial.follow_ups, initial.follow_ups);
  assert.deepEqual(
    (await plans()).map((p) => p.id),
    [appointment.appointment_id],
  );
  const final = (await reviewHold(a, partial, 1)).command;
  await bookingLinks(a.token, final);
  const allHeld = await read();
  assertBookingState(allHeld, "pre_confirmed", { held: 2, confirmed: 0 });
  assert.equal(allHeld.revision, partial.revision + 1);
  assert.deepEqual(allHeld.follow_ups, initial.follow_ups);
  assert.deepEqual(
    (await plans()).map((p) => p.id),
    [appointment.appointment_id],
  );
  const [reception, wedding] = (await coverage(a, allHeld)).links.map((link) => link.id);
  await bookingStatus(b, reception, "Confirmed");
  const mixed = await refresh(a, event_id);
  assertBookingState(mixed, "confirmed", { held: 1, confirmed: 1 });
  assert.deepEqual(mixed.follow_ups, initial.follow_ups);
  assert.deepEqual(
    (await plans()).map((p) => p.id),
    [appointment.appointment_id],
  );
  assert(!mixed.history.some((row) => row.kind === "visits_closed" || row.kind === "follow_ups_closed"));
  await bookingStatus(b, wedding, "Confirmed");
  const full = await refresh(a, event_id);
  assertBookingState(full, "confirmed", { held: 0, confirmed: 2, full: true });
  assert.deepEqual(await plans(), []);
  assert(full.follow_ups.length && full.follow_ups.every((f) => f.closed_by_event && f.completed_at));
  for (const kind of ["visits_closed", "follow_ups_closed"]) {
    const rows = full.history.filter((row) => row.kind === kind);
    assert.equal(rows.length, 1);
    assert.equal((rows[0].details as { revision: number }).revision, full.revision);
    assert.equal((rows[0].details as { source: string }).source, "booking");
    assert.equal(rows[0].actor_staff_id, null);
  }
  assert.deepEqual(await bookingLinks(a.token, first), { revision: partial.revision, replayed: true });
  assert.deepEqual(await bookingLinks(a.token, final), { revision: allHeld.revision, replayed: true });
  const quoteRetry = await recordSentQuote(a.token, sent);
  assert(quoteRetry.kind === "saved" && quoteRetry.replayed);
  assert.deepEqual(await refresh(b, event_id), full);

  await bookingStatus(b, reception, "Inquiry");
  const oneLeft = await refresh(a, event_id);
  assertBookingState(oneLeft, "confirmed", { held: 0, confirmed: 1 });
  assert.deepEqual(oneLeft.follow_ups, full.follow_ups);
  // Booking's writer supports reverting to Inquiry, but not the historical
  // Cancelled enum. Let it clear occupancy, then seed that status and its
  // matching history entry only on this disposable, now non-blocking row.
  await bookingStatus(b, wedding, "Inquiry");
  const cancelled = await db.query(
    `update public.bookings set status='cancelled',
       json=array_append(json, json[array_upper(json,1)] || jsonb_build_object('status','Cancelled'))
     where id=$1 and status='inquiry' and not exists (
       select from public.booking_occupancies where booking_id=$1)`,
    [wedding],
  );
  assert.equal(cancelled.rowCount, 1);
  const before = await bookingSnapshot(db, [reception, wedding]);
  const restored = await refresh(b, event_id);
  assertBookingState(restored, "quote_sent", { held: 0, confirmed: 0 });
  assert.equal(restored.owner_staff_id, initial.owner_staff_id);
  assert.deepEqual(
    restored.history.filter((row) => row.kind === "quote_sent"),
    evidence,
  );
  assert.deepEqual(restored.follow_ups, full.follow_ups);
  assert.deepEqual(await plans(), []);
  const inactive = await coverage(a, restored);
  assert.deepEqual(inactive.covered, []);
  assert.deepEqual(
    inactive.links.map((link) => [link.retired, link.booking?.status]),
    [
      [true, "inquiry"],
      [true, "cancelled"],
    ],
  );
  assert.deepEqual(await refresh(a, event_id), restored);
  assert.deepEqual(await bookingSnapshot(db, [reception, wedding]), before);
  assert.deepEqual(
    (await plans(unrelated)).map((p) => p.id),
    [other.appointment_id],
  );
  const unaffected = await getEvent(b.client, unrelated);
  assert(unaffected?.follow_ups.every((f) => !f.completed_at));
  console.log("Quote history, open work until full confirmation, retries and final cancellation passed");
}

async function verifyLoss(db: Client, input: CreateEvent, a: FixtureSession, b: FixtureSession) {
  assert(a.staff && b.staff);
  // April 2031 belongs to the independent Booking concurrency suite.
  const event = await inquiry(a, input, slots("2031-11-12", "2031-11-14"));
  const event_id = event.id;
  const receptionId = event.functions[0].id;
  const hold = (await reviewHold(a, event, 0)).command;
  const loss = {
    event_id,
    request_id: randomUUID(),
    revision: 1,
    decision: "no_response",
    quote_id: null,
    reason: null,
    note: "No reply about Wedding",
  };
  await contend(
    db,
    event_id,
    () => bookingLinks(a.token, hold),
    () => markEventLost(b.token, loss),
    "CR003",
  );
  const afterHold = await current(a, event_id);
  assertBookingState(afterHold, "pre_confirmed", { held: 1, confirmed: 0 });
  assert.equal(afterHold.revision, 2);
  assert.deepEqual(afterHold.follow_ups, event.follow_ups);
  const held = (await coverage(a, afterHold)).links[0].id;
  const snapshot = () => bookingSnapshot(db, [held]);
  const blocked = async (active: typeof event) => {
    const before = await snapshot();
    await assert.rejects(markEventLost(b.token, { ...loss, revision: active.revision }), { code: "CR003" });
    await assert.rejects(
      changeOpenStage(b.token, {
        ...target(active),
        stage: "quote_sent",
        request_id: randomUUID(),
      }),
      { code: "CR003" },
    );
    await assert.rejects(
      asStaff(b.token, (sql) =>
        sql.query("update public.crm_events set stage='lost' where id=$1", [event_id]),
      ),
      { code: "CR003" },
    );
    assert.deepEqual(await current(a, event_id), active);
    assert.deepEqual((await coverage(a, active)).covered, [receptionId]);
    assert.deepEqual(await snapshot(), before);
  };
  await blocked(afterHold);
  await bookingStatus(a, held, "Confirmed");
  const confirmed = await refresh(b, event_id);
  assertBookingState(confirmed, "confirmed", { held: 0, confirmed: 1 });
  await blocked(confirmed);
  await bookingStatus(a, held, "Inquiry");
  const open = await refresh(b, event_id);
  assertBookingState(open, "new_inquiry", { held: 0, confirmed: 0 });
  assert.deepEqual(open.follow_ups, event.follow_ups);
  const unchanged = await snapshot();
  const nextHold = (await reviewHold(a, open, 1)).command;
  const reviewedLoss = { ...loss, revision: open.revision, request_id: randomUUID() };
  await contend(
    db,
    event_id,
    () => markEventLost(b.token, reviewedLoss),
    () => bookingLinks(a.token, nextHold),
    "stale",
  );
  const lost = await current(a, event_id);
  assert.equal(lost.stage, "lost");
  assert.equal(lost.revision, open.revision + 1);
  assert.equal(lost.loss?.kind, "no_response");
  assert(lost.follow_ups.every((item) => item.closed_by_event));
  assert.equal(lost.history.filter((row) => row.kind === "hold_placed").length, 1);
  assert.equal(lost.history.filter((row) => row.kind === "no_response").length, 1);
  assert.deepEqual(await bookingLinks(a.token, hold), { revision: 2, replayed: true });
  assert((await markEventLost(b.token, reviewedLoss)).replayed);
  const retained = await coverage(a, lost);
  assert.deepEqual(retained.covered, []);
  assert.equal(retained.links.length, 1);
  assert.equal(retained.links[0].id, held);
  assert.equal(retained.links[0].booking?.status, "inquiry");
  await assert.rejects(reviewHold(a, lost, 1), { kind: "stale" });
  assert.deepEqual(await current(a, event_id), lost);
  const reopen = { ...target(lost), stage: "quote_sent", request_id: randomUUID() };
  await changeOpenStage(b.token, reopen);
  const reopened = await current(a, event_id);
  assertBookingState(reopened, "quote_sent", { held: 0, confirmed: 0 });
  assert.equal(reopened.owner_staff_id, event.owner_staff_id);
  assert.deepEqual(reopened.follow_ups, lost.follow_ups);
  assert.deepEqual(reopened.history.slice(0, lost.history.length), lost.history);
  assert.equal(reopened.history.at(-1)?.kind, "inquiry_reopened");
  assert.equal(reopened.sentPrice, undefined);
  assert.deepEqual((await coverage(b, reopened)).links, retained.links);
  assert((await changeOpenStage(b.token, reopen)).replayed);
  assert((await markEventLost(b.token, reviewedLoss)).replayed);
  assert.deepEqual(await current(b, event_id), reopened);
  assert.deepEqual(await snapshot(), unchanged);
  await markEventLost(a.token, {
    ...loss, decision: "declined", reason: "Other", note: "Declined an external quote",
    request_id: randomUUID(), revision: reopened.revision,
  });
  const unpriced = await current(a, event_id);
  assert.equal(unpriced.loss?.kind, "quote_declined");
  assert.equal(unpriced.loss?.amount_paise, null);
  assert.equal(unpriced.loss?.gst, null);
  console.log("Verified both loss and hold race orders and blocked overrides with active reservations");
}
// Queue both real writers behind the same event lock in a known order.
// The second connection can wait on the first waiter's tuple lock.
async function contend(
  db: Client,
  eventId: string,
  winner: () => Promise<unknown>,
  stale: () => Promise<unknown>,
  rejection: "stale" | "CR003",
) {
  const attempts: Promise<unknown>[] = [];
  await db.query("begin");
  try {
    await db.query("select id from crm_events where id=$1 for update", [eventId]);
    for (const run of [winner, stale]) {
      attempts.push(run().catch((error) => error.kind ?? error.code ?? "unexpected"));
      await waitForWriters(db, attempts.length);
    }
  } finally {
    await db.query("rollback");
  }
  const [saved, rejected] = await Promise.all(attempts);
  assert(saved && typeof saved === "object" && "replayed" in saved && saved.replayed === false);
  assert.equal(rejected, rejection);
}

async function verifyChangedContact(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
) {
  const original = await inquiry(a, input, slots("2031-05-12", "2031-05-14"));
  const event_id = original.id;
  const [r, w] = original.functions.map((f) => f.id);
  const first = (await reviewHold(a, original, 0)).command;
  await bookingLinks(a.token, first);
  const partial = await current(a, event_id);
  const { command: stale } = await release(a, partial, 0);
  const rename = async (revision: number, full_name: string) =>
    changeContact(a.token, {
      operation: "edit",
      event_id,
      revision,
      contact_id: original.contacts[0].id,
      make_primary: true,
      full_name,
      phone: "9876543210",
      relationship: "Bride",
    });

  await rename(2, "Demo Renamed");
  const edited = await current(b, event_id);
  const reviewed = await coverage(a, edited);
  assert.deepEqual(reviewed.covered, []);
  assert.deepEqual(reviewed.links[0].current, [r]);
  assert.equal(reviewed.links[0].booking?.status, "preconfirmed");
  assert.equal(reviewed.availability?.[r]["Blue House"].kind, "review");
  assert.equal(reviewed.actions?.[r], undefined);
  await assert.rejects(bookingLinks(a.token, stale), { kind: "stale" });
  await assert.rejects(release(a, edited, 0), { kind: "changed" });
  await assert.rejects(reviewHold(a, edited, 0), { kind: "stale" });
  // The contact no longer matches Booking. Refresh must preserve the last
  // verified count and cannot authorize another reservation on this slot.
  const firstId = reviewed.links[0].id;
  const before = await bookingSnapshot(db, [firstId]);
  const uncertain = await refresh(b, event_id);
  assertBookingState(uncertain, "pre_confirmed", { held: 1, confirmed: 0, review: true });
  assert.deepEqual(uncertain.follow_ups, original.follow_ups);
  assert.deepEqual(await refresh(a, event_id), uncertain);
  assert.deepEqual(await bookingSnapshot(db, [firstId]), before);
  // A mismatch protects the held slot, but not unrelated service notes.
  const updated = await changeFunction(a.token, {
    eventId: event_id, revision: uncertain.revision, action: "edit", functionId: w,
    value: functionInput({ ...functionDraft(uncertain.functions[1]), notes: "Bring extra chairs" }),
  });
  const reviewedEdit = await refresh(a, event_id);
  assert.equal(reviewedEdit.functions[1].notes, "Bring extra chairs");
  assertBookingState(reviewedEdit, "pre_confirmed", { held: 1, confirmed: 0, review: true });
  assert.deepEqual(await bookingSnapshot(db, [firstId]), before);
  await rename(updated, "Demo Bride");
  const restored = await refresh(b, event_id);
  assertBookingState(restored, "pre_confirmed", { held: 1, confirmed: 0 });
  assert.deepEqual((await coverage(b, restored)).covered, [r]);
  await bookingLinks(a.token, (await reviewHold(a, restored, 1)).command);
  const both = await current(a, event_id);
  assertBookingState(both, "pre_confirmed", { held: 2, confirmed: 0 });
  const ids = (await coverage(b, both)).links.map((link) => link.id);
  const { command: end } = await release(a, both, 1);
  await assert.rejects(bookingLinks(outsider.token, end), { code: "42501" });
  const intact = await bookingSnapshot(db, ids);
  await rename(both.revision, "Demo Updated");
  await assert.rejects(bookingLinks(a.token, end), { kind: "stale" });
  const mismatched = await refresh(a, event_id);
  assertBookingState(mismatched, "pre_confirmed", { held: 2, confirmed: 0, review: true });
  assert.deepEqual((await coverage(a, mismatched)).covered, []);
  assert.deepEqual(await bookingSnapshot(db, ids), intact);
  await rename(mismatched.revision, "Demo Bride");
  await bookingStatus(b, ids[1], "Inquiry");
  const fresh = await refresh(a, event_id);
  const ended = await coverage(a, fresh);
  assert.deepEqual(ended.covered, [r]);
  assert.equal(ended.links[1].booking?.status, "inquiry");
  assert.equal(ended.actions?.[w], "hold");
  const replacement = await reviewHold(a, fresh, 1);
  await bookingLinks(a.token, replacement.command);
  const replaced = await current(a, event_id);
  assertBookingState(replaced, "pre_confirmed", { held: 2, confirmed: 0 });
  assert.deepEqual((await coverage(a, replaced)).covered, [r, w]);
  assert.deepEqual(replaced.follow_ups, original.follow_ups);
  assert.deepEqual(await bookingSnapshot(db, [firstId]), before);
}
