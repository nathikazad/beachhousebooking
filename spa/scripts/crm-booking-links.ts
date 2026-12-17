import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";

import { markEventLost } from "../src/utils/lib/crm/outcomes.server";
import { reopenInquiry } from "../src/utils/lib/crm/reopen.server";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { plainOption, putOption } from "../src/utils/lib/crm/quotes";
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
import { filterEvents } from "../src/utils/lib/crm/eventFilters";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";

import {
  bookingSnapshot,
  bookingStatus,
  inquiry,
  list as coverage,
  nextStep,
  prepare as reviewHold,
  read as current,
  release,
  slots,
  target,
} from "./crm-reservation-fixtures";
import {
  verifyLegacyReservations,
  verifyFullRelease,
  verifyConversionRemoval,
} from "./crm-reservation-review";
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
  assert.equal(preview.converts, false);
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
  assert(!JSON.stringify(booked).includes("Private family arrangement"));
  for (const rep of [a, b]) {
    const own = await coverage(rep, await read());
    const foreign = await coverage(rep, second);
    const expected: { holder: string; start: string; end: string } = {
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
  assert.equal(partial.stage, "new_inquiry");
  assert.deepEqual(partial.follow_ups, first.follow_ups);
  assert.deepEqual(partial.functions, first.functions);
  assert.equal(partial.functions[0].stays[0].notes, "Private family arrangement");
  assert(!JSON.stringify(await list(2)).includes("Private family arrangement"));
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
  const { command: finalCommand, preview: last } = await reviewHold(b, partial, 1);
  const { command: competing } = await reviewHold(a, partial, 1);
  assert(last.converts);
  const race = await Promise.allSettled([
    bookingLinks(b.token, finalCommand),
    bookingLinks(a.token, competing),
  ]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  const converted = await read();
  assert.equal(converted.stage, "converted");
  assert.deepEqual(converted.functions, first.functions);
  assert(converted.follow_ups.every((f) => f.completed_at && f.closed_by_event));
  const decisions = converted.history.filter((h) => h.kind === "stage_changed");
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].actor_staff_id, converted.updated_by);
  assert(decisions[0].occurred_at);
  assert.deepEqual(
    (decisions[0].details as { bookings: { status: string }[] }).bookings.map((row) => row.status),
    ["confirmed", "preconfirmed"],
  );
  const visible = async (owner: string, stage: "converted" | "new_inquiry") =>
    filterEvents(await listTimeline(a.client, a.staff!.id), {
      staff: [owner],
      stage: [stage],
      visit: [],
    }).matches.some((e) => e.id === id);
  assert(await visible(a.staff.id, "converted"));

  const verified = await list(3);
  assert.equal(verified.canReopen, false);
  const wedding = verified.links[1].id;
  const promoted = await coverage(b, second);
  assert.deepEqual(promoted.availability?.[second.functions[0].id]?.["Blue House"], {
    kind: "booked",
    bookingId: reception,
  });
  await assert.rejects(release(a, converted, 0), { kind: "changed" });
  const reopen = {
    action: "reopen",
    review: (await list(3)).review,
    event_id: id,
    revision: 3,
    owner: b.staff.id,
    request_id: randomUUID(),
    item: {
      assignee_staff_id: a.staff.id,
      recipient_contact_id: first.contacts[1].id,
      action: "call",
      due_at: "2027-01-07T10:00:00+05:30",
    },
  };
  await assert.rejects(bookingLinks(a.token, reopen), { kind: "stale" });

  // An ended reservation can be reinstated in Booking while CRM is
  // reviewing a cancellation. The old receipt cannot reopen new coverage.
  await bookingStatus(b, wedding, "Inquiry");
  const oldReview = await list(3);
  assert.equal(oldReview.canReopen, true);
  reopen.review = oldReview.review;
  await bookingStatus(b, wedding, "Preconfirmed");
  assert.equal((await list(3)).canReopen, false);
  await assert.rejects(bookingLinks(a.token, reopen), { kind: "changed" });
  await bookingStatus(b, wedding, "Inquiry");
  const review = await list(3);
  reopen.review = review.review;
  const before = await bookingSnapshot(db, [reception, wedding]);
  await assert.rejects(bookingLinks(outsider.token, reopen), { code: "42501" });
  assert.deepEqual(review.covered, [r]);
  assert.deepEqual(
    review.links.map((l) => l.functions),
    [[r], [w]],
  );
  await assert.rejects(
    bookingLinks(a.token, {
      ...reopen,
      item: { ...reopen.item, recipient_contact_id: second.contacts[0].id },
    }),
    { code: "23503" },
  );
  assert.equal((await read()).stage, "converted");
  await bookingLinks(a.token, reopen);
  assert.deepEqual(await bookingLinks(a.token, reopen), { revision: 4, replayed: true });
  const reopened = await read();
  assert.equal(reopened.stage, "new_inquiry");
  assert.equal(reopened.owner_staff_id, b.staff.id);
  assert(await visible(b.staff.id, "new_inquiry"));
  assert.deepEqual(
    reopened.follow_ups
      .filter((f) => !f.completed_at)
      .map((f) => [f.recipient_contact_id, f.assignee_staff_id]),
    [[first.contacts[1].id, a.staff.id]],
  );

  assert.deepEqual(await bookingSnapshot(db, [reception, wedding]), before);
  await bookingLinks(a.token, (await reviewHold(a, reopened, 1)).command);
  const replaced = await read();
  assert.equal(replaced.stage, "converted");
  const rechecked = await list(5);
  assert.deepEqual(rechecked.covered, [r, w]);
  assert.deepEqual(
    rechecked.links.map((l) => l.retired),
    [false, true, false],
  );
  assert.notEqual(rechecked.links[2].id, wedding);
  assert.deepEqual(await bookingSnapshot(db, [reception, wedding]), before);
  await verifyQuotedConversion(input, a, b);
  await verifyLoss(db, input, a, b);
  await verifyChangedContact(db, input, a, b, outsider);
  await verifyLegacyReservations(db, input, a, b, outsider);
  await verifyFullRelease(db, input, a, b, outsider);
  await verifyConversionRemoval(db, input, a, b, outsider);
  await verifyReservationRaces(db, input, a, b);
  console.log(
    "Verified genuine hold, conflict, promotion, cancellation, reviewed reopen, replacement and status history",
  );
}
// Exercise the actual stage writers and closure triggers together. The other
// event has the same staff and dates, so a broad close would fail this check.
async function verifyQuotedConversion(input: CreateEvent, a: FixtureSession, b: FixtureSession) {
  assert(a.staff && b.staff);
  const option = {
    ...plainOption(21000000, "Reception"),
    inclusions: "Valet and venue",
    deposit_terms: "Return at checkout",
  };
  const { event_id } = await createEvent(a.token, {
    ...input,
    functions: slots("2031-03-12", "2031-03-14"),
    request_id: randomUUID(),
    estimate_paise: option.amount_paise,
    quotes: putOption(undefined, option),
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
  const initial = await read();
  const preview = { mode: "preview", eventId: event_id, revision: initial.revision };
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
  assert.equal(partial.stage, "quote_sent");
  assert.deepEqual(partial.follow_ups, initial.follow_ups);
  assert.deepEqual(
    (await plans()).map((p) => p.id),
    [appointment.appointment_id],
  );
  const final = (await reviewHold(a, partial, 1)).command;
  await bookingLinks(a.token, final);
  const converted = await read();
  assert.equal(converted.revision, partial.revision + 1);
  assert.equal(converted.stage, "converted");
  assert.deepEqual(await plans(), []);
  assert(converted.follow_ups.every((f) => f.closed_by_event && f.completed_at));
  for (const kind of ["visits_closed", "follow_ups_closed", "stage_changed"]) {
    const rows = converted.history.filter((row) => row.kind === kind);
    assert.equal(rows.length, 1);
    assert.equal((rows[0].details as { revision: number }).revision, converted.revision);
  }
  assert.deepEqual(await bookingLinks(a.token, first), { revision: partial.revision, replayed: true });
  assert.deepEqual(await bookingLinks(a.token, final), { revision: converted.revision, replayed: true });
  const quoteRetry = await recordSentQuote(a.token, sent);
  assert(quoteRetry.kind === "saved" && quoteRetry.replayed);
  assert.deepEqual((await read()).history, converted.history);
  const hold = (await coverage(a, converted)).links[0].id;
  await bookingStatus(a, hold, "Inquiry");
  const target = { event_id, revision: converted.revision };
  const current = await bookingLinks(a.token, { ...target, action: "list" });
  assert("review" in current);
  await bookingLinks(a.token, {
    ...target,
    action: "reopen",
    review: current.review,
    request_id: randomUUID(),
    owner: b.staff.id,
    item: {
      recipient_contact_id: quoted.contacts[0].id,
      assignee_staff_id: a.staff.id,
      action: "call",
      due_at: "2099-03-17T09:00:00+05:30",
      note: "Replace the Reception hold",
    },
  });
  const reopened = await read();
  assert.equal(reopened.stage, "quote_sent");
  assert.equal(reopened.owner_staff_id, b.staff.id);
  assert.deepEqual(
    reopened.history.filter((row) => row.kind === "quote_sent"),
    evidence,
  );
  assert.deepEqual(
    reopened.follow_ups.filter((f) => !f.completed_at).map((f) => f.note),
    ["Replace the Reception hold"],
  );
  assert.equal(reopened.follow_ups.filter((f) => f.closed_by_event).length, initial.follow_ups.length);
  assert.deepEqual(await plans(), []);
  assert.deepEqual(
    (await plans(unrelated)).map((p) => p.id),
    [other.appointment_id],
  );
  const unaffected = await getEvent(b.client, unrelated);
  assert(unaffected?.follow_ups.every((f) => !f.completed_at));
  console.log("Quote sent, partial hold, visit retirement, interrupted retries and scoped reopening passed");
}

async function verifyLoss(db: Client, input: CreateEvent, a: FixtureSession, b: FixtureSession) {
  assert(a.staff && b.staff);
  // April 2031 belongs to the independent Booking concurrency suite.
  const event = await inquiry(a, input, slots("2031-11-12", "2031-11-14"));
  const event_id = event.id;
  const receptionId = event.functions[0].id;
  const hold = (await reviewHold(a, event, 0)).command;
  const reopen = nextStep(a, event);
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
  const afterHold = await getEvent(a.client, event_id);
  assert.equal(afterHold?.stage, "new_inquiry");
  assert.equal(afterHold.revision, 2);
  assert.deepEqual(afterHold.follow_ups, event.follow_ups);
  const held = (await coverage(a, afterHold)).links[0].id;
  const snapshot = () => bookingSnapshot(db, [held]);
  const unchanged = await snapshot();
  const finalLink = (await reviewHold(a, afterHold, 1)).command;
  const reviewedLoss = { ...loss, revision: 2, request_id: randomUUID() };
  await contend(
    db,
    event_id,
    () => markEventLost(b.token, reviewedLoss),
    () => bookingLinks(a.token, finalLink),
    "stale",
  );
  const lost = await getEvent(a.client, event_id);
  assert.equal(lost?.stage, "lost");
  assert.equal(lost.revision, 3);
  assert.equal(lost.loss?.kind, "no_response");
  assert(lost.follow_ups.every((item) => item.closed_by_event));
  assert.equal(lost.history.filter((row) => row.kind === "hold_placed").length, 1);
  assert.equal(lost.history.filter((row) => row.kind === "no_response").length, 1);
  assert(!lost.history.some((row) => row.kind === "stage_changed" || row.kind === "hold_released"));
  assert.deepEqual(await bookingLinks(a.token, hold), { revision: 2, replayed: true });
  const retained = await bookingLinks(a.token, { action: "list", event_id, revision: 3 });
  assert("links" in retained);
  assert.deepEqual(retained.covered, [receptionId]);
  assert.equal(retained.links.length, 1);
  assert.equal(retained.links[0].id, held);
  assert.equal(retained.links[0].booking?.status, "preconfirmed");
  await assert.rejects(
    bookingLinks(a.token, {
      ...reopen,
      action: "reopen",
      request_id: randomUUID(),
      event_id,
      revision: 3,
      review: retained.review,
      item: { ...reopen.item, recipient_contact_id: event.contacts[0].id },
    }),
    { kind: "stale" },
  );
  await assert.rejects(reviewHold(a, lost, 1), { kind: "stale" });
  assert.deepEqual(await snapshot(), unchanged);
  // A partial hold stays linked. Only the loss decision can reopen this inquiry.
  await reopenInquiry(a.token, {
    event_id,
    revision: lost.revision,
    loss_id: lost.loss.id,
    request_id: randomUUID(),
    owner_staff_id: b.staff.id,
    item: {
      ...reopen.item,
      recipient_contact_id: event.contacts[0].id,
      note: "Check Wedding plans",
    },
  });
  const restored = await getEvent(a.client, event_id);
  assert.equal(restored?.stage, "new_inquiry");
  assert.deepEqual(restored.history.slice(0, -1), lost.history);
  assert.equal(restored.history.at(-1)?.kind, "inquiry_reopened");
  assert.deepEqual(
    restored.follow_ups.filter((f) => f.closed_by_event),
    lost.follow_ups,
  );
  assert.deepEqual(
    restored.follow_ups.filter((f) => !f.completed_at).map((f) => f.note),
    ["Check Wedding plans"],
  );
  const afterReopen = await bookingLinks(a.token, {
    action: "list",
    event_id,
    revision: restored.revision,
  });
  assert("links" in afterReopen);
  assert.deepEqual(afterReopen.covered, retained.covered);
  assert.deepEqual(afterReopen.links, retained.links);
  assert.deepEqual(await snapshot(), unchanged);
  console.log(
    "Verified partial link and loss contention in both orders with intact Booking rows and coverage",
  );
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
  await assert.rejects(release(a, edited, 0), { kind: "scope" });
  await assert.rejects(reviewHold(a, edited, 0), { kind: "stale" });
  // Another function can still be held. A mismatched sibling cannot close
  // the inquiry or authorize release, even if the number still matches.
  const second = await reviewHold(a, edited, 1);
  assert.equal(second.preview.converts, false);
  await bookingLinks(a.token, second.command);
  const both = await current(a, event_id);
  assert.equal(both.stage, "new_inquiry");
  assert.deepEqual(both.follow_ups, original.follow_ups);
  const currentLinks = await coverage(b, both);
  assert.deepEqual(currentLinks.covered, [w]);
  const ids = currentLinks.links.map((l) => l.id);
  const snapshot = () => bookingSnapshot(db, ids);
  const before = await snapshot();
  const { command: end } = await release(a, both, 1);
  await assert.rejects(bookingLinks(outsider.token, end), { code: "42501" });
  await rename(4, "Demo Bride");
  await assert.rejects(bookingLinks(a.token, end), { kind: "stale" });
  const renamed = await current(a, event_id);
  assert.deepEqual((await coverage(a, renamed)).covered, [r]);
  assert.equal(renamed.stage, "new_inquiry");
  assert.deepEqual(await snapshot(), before);
  await bookingStatus(b, ids[1], "Inquiry");
  const fresh = await current(a, event_id);
  const ended = await coverage(a, fresh);
  assert.deepEqual(ended.covered, [r]);
  assert.equal(ended.links[1].booking?.status, "inquiry");
  assert.equal(ended.actions?.[w], "hold");
  const replacement = await reviewHold(a, fresh, 1);
  assert(replacement.preview.converts);
  await bookingLinks(a.token, replacement.command);
  const converted = await current(a, event_id);
  assert.equal(converted.stage, "converted");
  assert.deepEqual((await coverage(a, converted)).covered, [r, w]);
  await rename(converted.revision, "Demo Updated");
  const mismatched = await current(a, event_id);
  assert.equal(mismatched.stage, "converted");
  const invalid = await coverage(a, mismatched);
  assert.equal(invalid.covered.length, 0);
  const protectedIds = invalid.links.map((l) => l.id);
  const intact = await bookingSnapshot(db, protectedIds);
  const reopen = {
    ...target(mismatched),
    action: "reopen",
    request_id: randomUUID(),
    review: invalid.review,
    ...nextStep(b, mismatched),
  };
  await bookingLinks(a.token, reopen);
  assert.deepEqual(await bookingSnapshot(db, protectedIds), intact);
  const open = await current(a, event_id);
  assert.equal(open.stage, "new_inquiry");
  assert.equal(open.follow_ups.filter((f) => !f.completed_at).length, 1);
  assert.deepEqual((await coverage(a, open)).covered, []);
  await rename(open.revision, "Demo Bride");
}
