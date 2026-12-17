import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { mutateBookingState } from "../src/utils/lib/booking";
import { fetchLatestBooking } from "../src/utils/lib/db";
import { defaultForm, Property } from "../src/utils/lib/bookingType";
import { markEventLost } from "../src/utils/lib/crm/outcomes.server";
import { reopenInquiry } from "../src/utils/lib/crm/reopen.server";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { plainOption, putOption } from "../src/utils/lib/crm/quotes";
import { changeAppointment } from "../src/utils/lib/crm/appointments.server";
import { readAppointments } from "../src/utils/lib/crm/appointments";
import { changeContact } from "../src/utils/lib/crm/contacts.server";
import { functionDraft, functionInput } from "../src/utils/lib/crm/functions";
import { handoffFunctions, type BookingCoverage } from "../src/utils/lib/crm/handoff";
import { staffFixtures } from "./crm-fixtures";
import { login, type FixtureSession } from "./crm-integration";
import { getEventWithHistory as getEvent } from "./crm-record";
import { asStaff, createEvent } from "../src/utils/lib/crm/events.server";
import { bookingLinks } from "../src/utils/lib/crm/bookingLinks.server";
import { functionChoices } from "../src/utils/lib/crm/functionChoices";
import { changeFunction } from "../src/utils/lib/crm/functions.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { filterEvents } from "../src/utils/lib/crm/eventFilters";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";

async function bookingSnapshot(db: Client, ids: string[]) {
  return (await db.query("select * from public.bookings where id=any($1) order by id", [ids])).rows;
}

// Disposable stack only. Do not repurpose the four seed rows or their occupancy.
export async function verifyBookingLinks(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
) {
  assert(a.staff && b.staff);
  const fixtureIds: string[] = [];
  async function reservation(day: string, status: string, property: string) {
    const start = day + "T04:30:00Z",
      end = day + "T14:30:00Z";
    const entry = {
      bookingType: "Event",
      events: [{ eventName: "Celebration", startDateTime: start, endDateTime: end, properties: [property] }],
    };
    const {
      rows: [row],
    } = await db.query(
      `insert into public.bookings(client_name,client_phone_number,status,
        check_in,check_out,properties,json) values ('Demo Bride','9876543210',$1,$2,$3,array[$4::property],array[$5::jsonb]) returning id::text`,
      [status, start, end, property, entry],
    );
    fixtureIds.push(row.id);
    return row.id as string;
  }
  const state = async (id: string, status: string) =>
    db.query("update public.bookings set status=$2 where id=$1", [id, status]);
  const snapshot = () => bookingSnapshot(db, fixtureIds);
  const functions = [
    {
      name: "Reception",
      event_date: "2027-02-12",
      choices: { ...functionChoices(), venues: ["Blue House" as const], stay_requested: "yes" as const },
      stays: [{ property: "Glass House", guest_count: 14, notes: "Private family arrangement" }],
    },
    { name: "Wedding", event_date: "2027-02-14" },
  ];
  const make = async () =>
    (await createEvent(a.token, { ...input, functions, request_id: randomUUID() })).event_id;
  try {
    const reception = await reservation("2027-02-12", "preconfirmed", "bluehouse");
    const wedding = await reservation("2027-02-14", "confirmed", "glasshouse");
    const other = await reservation("2027-02-12", "quotation", "bluehouse");
    const id = await make();
    const read = async () => {
      const record = await getEvent(a.client, id);
      assert(record);
      return record;
    };
    const first = await read();
    const [r, w] = first.functions.map((f) => f.id);
    const preview = (booking_id: string, fn: string, revision = 1) => ({
      event_id: id,
      revision,
      action: "preview",
      booking_id,
      functions: [fn],
    });
    const list = async (revision: number) => {
      const data = await bookingLinks(a.token, { action: "list", event_id: id, revision });
      assert("links" in data);
      return data;
    };
    const prepare = async (booking: string, fn: string, revision: number, token = a.token) => {
      const command = preview(booking, fn, revision);
      const result = await bookingLinks(token, command);
      assert("proof" in result && !("paid" in result.booking));
      return { ...command, action: "link", proof: result.proof, request_id: randomUUID() };
    };
    await assert.rejects(bookingLinks(outsider.token, preview(reception, r)), { code: "42501" });
    await assert.rejects(bookingLinks(a.token, preview(wedding, r)), { kind: "schedule" });
    await assert.rejects(bookingLinks(a.token, preview(other, r)), { kind: "ineligible" });
    await assert.rejects(bookingLinks(a.token, preview("9223372036854775807", r)), { kind: "missing" });
    const secondId = await make();
    const second = await getEvent(b.client, secondId);
    assert(second);
    await assert.rejects(bookingLinks(a.token, preview(reception, second.functions[0].id)), {
      kind: "invalid",
    });
    const stale = await prepare(reception, r, 1);
    await state(reception, "cancelled");
    await assert.rejects(bookingLinks(a.token, stale), { kind: "changed" });
    assert.equal((await read()).revision, 1);
    await state(reception, "preconfirmed");
    const before = await snapshot();
    const command = await prepare(reception, r, 1);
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
    await assert.rejects(bookingLinks(a.token, { ...command, functions: [w] }), { kind: "stale" });
    await assert.rejects(
      bookingLinks(a.token, { ...preview(reception, second.functions[0].id), event_id: secondId }),
      { kind: "duplicate" },
    );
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
    // The last unresolved function may be dropped. This must leave the
    // inquiry open until the separate review and conversion tested below.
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
    const finalCommand = await prepare(wedding, w, 2, b.token);
    const competing = await prepare(wedding, w, 2);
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
      ["preconfirmed", "confirmed"],
    );
    const visible = async (owner: string, stage: "converted" | "new_inquiry") =>
      filterEvents(await listTimeline(a.client, a.staff!.id), {
        staff: [owner],
        stage: [stage],
        visit: [],
      }).matches.some((e) => e.id === id);
    assert(await visible(a.staff.id, "converted"));
    assert.deepEqual(await snapshot(), before);
    await state(reception, "confirmed");
    assert.equal((await list(3)).links[0].booking?.status, "confirmed");
    assert.deepEqual((await read()).history, converted.history);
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
    await state(reception, "cancelled");
    const review = await list(3);
    reopen.review = review.review;
    await state(reception, "confirmed");
    await state(wedding, "cancelled");
    await assert.rejects(bookingLinks(a.token, reopen), { kind: "changed" });
    await state(wedding, "confirmed");
    await state(reception, "cancelled");
    await assert.rejects(bookingLinks(outsider.token, reopen), { code: "42501" });
    assert.deepEqual(review.covered, [w]);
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
    await state(other, "confirmed");
    await bookingLinks(a.token, await prepare(other, r, 4));
    assert.equal((await read()).stage, "converted");
    assert.deepEqual((await list(5)).covered, [w, r]);
    await db.query("delete from public.bookings where id=$1", [other]);
    assert.deepEqual((await list(5)).covered, [w]);
    await verifyQuotedConversion({ ...input, functions }, a, b, make, reservation, (id) =>
      state(id, "cancelled"),
    );
    await verifyRecovery(db, input, a, b, outsider, fixtureIds, functions, reservation);
    // An earlier partial link survives a separate loss decision. Neither
    // worker may silently carry its reviewed choice into a new revision.
    const event_id = await make();
    const inquiry = await getEvent(a.client, event_id);
    assert(inquiry);
    const [receptionId, weddingId] = inquiry.functions.map((row) => row.id);
    const held = await reservation("2027-02-12", "preconfirmed", "bluehouse");
    const confirmed = await reservation("2027-02-14", "confirmed", "glasshouse");
    const unchanged = await snapshot();
    const reviewed = async (booking: string, fn: string, revision: number) => {
      const input = { ...preview(booking, fn, revision), event_id };
      const checked = await bookingLinks(a.token, input);
      assert("proof" in checked);
      return { ...input, action: "link", proof: checked.proof, request_id: randomUUID() };
    };
    const hold = await reviewed(held, receptionId, 1);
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
    assert.deepEqual(afterHold.follow_ups, inquiry.follow_ups);
    const finalLink = await reviewed(confirmed, weddingId, 2);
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
    assert.equal(lost.history.filter((row) => row.kind === "booking_linked").length, 1);
    assert.equal(lost.history.filter((row) => row.kind === "no_response").length, 1);
    assert(!lost.history.some((row) => row.kind === "stage_changed" || row.kind === "booking_released"));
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
        event_id,
        revision: 3,
        review: retained.review,
        item: { ...reopen.item, recipient_contact_id: inquiry.contacts[0].id },
      }),
      { kind: "stale" },
    );
    await assert.rejects(reviewed(confirmed, weddingId, 3), { kind: "stale" });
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
        recipient_contact_id: inquiry.contacts[0].id,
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
    console.log(
      "Verified Booking holds, confirmation, conversion races, cancellation, reopen, replacement and deletion passed",
    );
  } finally {
    await db.query("delete from public.bookings where id=any($1)", [fixtureIds]);
  }
}

async function verifyRecovery(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
  fixtureIds: string[],
  functions: CreateEvent["functions"],
  reservation: (day: string, status: string, property: string) => Promise<string>,
) {
  assert(a.staff);
  async function make() {
    const { event_id } = await createEvent(a.token, { ...input, functions, request_id: randomUUID() });
    const record = await getEvent(a.client, event_id);
    assert(record);
    return record;
  }
  const original = await make();
  const event_id = original.id;
  const [r, w] = original.functions.map((f) => f.id);
  const handoffStates = (data: BookingCoverage) =>
    handoffFunctions(original.functions, data).map((row) => row.state);
  async function list(revision: number) {
    const data = await bookingLinks(a.token, { event_id, revision, action: "list" });
    assert("links" in data);
    return data;
  }
  async function prepare(booking_id: string, fn: string, revision: number, id = event_id, token = a.token) {
    const command = { action: "preview", booking_id, functions: [fn], event_id: id, revision };
    const result = await bookingLinks(token, command);
    assert("proof" in result);
    return { ...command, action: "link", proof: result.proof, request_id: randomUUID() };
  }
  const first = await reservation("2027-02-12", "preconfirmed", "bluehouse");
  const second = await reservation("2027-02-14", "confirmed", "glasshouse");
  const snapshot = () => bookingSnapshot(db, [first, second]);
  await bookingLinks(a.token, await prepare(first, r, 1));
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
      responsibilities: null,
    });
  await rename(2, "Demo Renamed");
  const renamed = await list(3);
  assert.deepEqual(renamed.covered, []);
  assert.equal(renamed.links[0].booking?.status, "preconfirmed");
  assert.deepEqual(handoffStates(renamed), ["review", "unlinked"]);
  await assert.rejects(prepare(second, r, 3), { kind: "release_first" });
  await db.query("update public.bookings set client_name='Demo Relative' where id=$1", [second]);
  await bookingLinks(a.token, await prepare(second, w, 3));
  const partial = await list(4);
  assert.deepEqual(partial.covered, [w]);
  assert.deepEqual(partial.links[0].current, [r]);
  assert.deepEqual(handoffStates(partial), ["review", "covered"]);
  assert.equal((await getEvent(a.client, event_id))?.stage, "new_inquiry");
  const release = {
    event_id,
    action: "release",
    revision: 4,
    review: partial.review,
    booking_id: first,
    request_id: randomUUID(),
  };
  await assert.rejects(bookingLinks(outsider.token, release), { code: "42501" });
  await db.query("update public.bookings set client_name='DEMO RENAMED' where id=$1", [first]);
  await assert.rejects(bookingLinks(a.token, release), { kind: "changed" });
  const revalidated = await list(4);
  assert.deepEqual(revalidated.covered, [r, w]);
  assert.deepEqual(handoffStates(revalidated), ["covered", "covered"]);
  await db.query("update public.bookings set status='cancelled' where id=$1", [first]);
  const cancelled = await list(4);
  assert.equal(cancelled.links[0].booking?.status, "cancelled");
  assert.deepEqual(handoffStates(cancelled), ["review", "covered"]);
  release.review = cancelled.review;
  const beforeRelease = await snapshot();
  await bookingLinks(a.token, release);
  assert.deepEqual(await bookingLinks(a.token, release), { revision: 5, replayed: true });
  assert.deepEqual(await snapshot(), beforeRelease);
  assert.deepEqual(handoffStates(await list(5)), ["unlinked", "covered"]);
  const target = { eventId: event_id, functionId: r };
  await changeFunction(a.token, { ...target, action: "delete", revision: 5 });
  assert.equal((await list(6)).links[0].names[r], "Reception");
  assert.equal((await getEvent(a.client, event_id))?.stage, "new_inquiry");
  await changeFunction(a.token, { ...target, action: "restore", revision: 6 });
  assert.deepEqual((await getEvent(a.client, event_id))?.functions, original.functions);
  assert.deepEqual((await list(7)).covered, [w]);
  await db.query("update public.bookings set status='confirmed' where id=$1", [first]);
  await bookingLinks(a.token, await prepare(first, r, 7));
  assert.equal((await list(8)).links.length, 2);
  assert.equal((await getEvent(a.client, event_id))?.stage, "converted");

  // Reopening after a contact correction retires only the mismatched CRM mapping.
  await rename(8, "Demo Bride");
  const review = await list(9);
  assert.deepEqual(handoffStates(review), ["review", "covered"]);
  assert(review.links.every((link) => link.booking?.status === "confirmed"));
  const beforeReopen = await snapshot();
  await bookingLinks(a.token, {
    action: "reopen",
    event_id,
    revision: 9,
    review: review.review,
    owner: a.staff.id,
    request_id: randomUUID(),
    item: {
      recipient_contact_id: original.contacts[0].id,
      assignee_staff_id: a.staff.id,
      action: "call",
      due_at: "2027-01-07T10:00:00+05:30",
    },
  });
  const reopened = await list(10);
  assert.deepEqual(handoffStates(reopened), ["unlinked", "covered"]);
  assert.deepEqual(reopened.links.map((link) => link.booking), review.links.map((link) => link.booking));
  assert.deepEqual(await snapshot(), beforeReopen);
  const open = await getEvent(a.client, event_id);
  assert.equal(open?.stage, "new_inquiry");
  assert.equal(open.follow_ups.filter((item) => !item.completed_at).length, 1);

  // An actual Stay projects only its own occupancy, even when a stale
  // event selection still contributes to the aggregate property list.
  const user = { id: a.staff.auth_user_id, displayName: a.staff.display_name };
  const day = "2028-03-03";
  const { bookingId } = await mutateBookingState(
    {
      ...defaultForm(),
      properties: [Property.Glasshouse],
      startDateTime: day + "T04:30:00.000Z",
      endDateTime: day + "T15:00:00.000Z",
      client: { name: "Demo Bride", phone: "9876543210" },
      status: "Preconfirmed",
      totalCost: 12000,
      costs: [{ name: "Venue", property: Property.Glasshouse, amount: 12000 }],
    },
    user,
  );
  const stay = String(bookingId);
  fixtureIds.push(stay);
  await db.query(
    "update public.bookings set properties=array['bluehouse','glasshouse']::property[] where id=$1",
    [stay],
  );
  const events = await Promise.all([make(), make()]);
  const hold = {
    holder: user.displayName,
    start: day + "T04:30:00.000Z",
    end: day + "T15:00:00.000Z",
  };
  const availability = async (event: typeof original, revision: number, token = b.token) => {
    const result = await bookingLinks(token, { action: "list", event_id: event.id, revision });
    assert("links" in result && result.availability);
    return result.availability[event.functions[0].id];
  };
  const originalBooking = await bookingSnapshot(db, [stay]);
  const commands = [];
  for (let index = 0; index < events.length; index++) {
    const event = events[index];
    const fn = event.functions[0];
    const edit = { eventId: event.id, action: "edit", functionId: fn.id };
    const draft = { ...functionDraft(fn), event_date: day, start_time: "10:00", end_time: "16:00" };
    draft.choices.venues = ["Blue House", "Glass House", "Annex"];
    await changeFunction(a.token, { ...edit, revision: 1, value: functionInput(draft) });
    await assert.rejects(availability(event, 1), { kind: "stale" });
    await assert.rejects(availability(event, 2, outsider.token), { code: "42501" });
    // Matching names and numbers do not establish ownership. No other
    // customer's identifiers, contact information or financials cross here.
    assert.deepEqual(await availability(event, 2), {
      "Blue House": { kind: "available" },
      "Glass House": { kind: "held", ...hold },
      Annex: { kind: "unsupported" },
    });
    await assert.rejects(prepare(stay, fn.id, 2, event.id), { kind: "schedule" });
    draft.choices.venues = ["Glass House"];
    await changeFunction(a.token, { ...edit, revision: 2, value: functionInput(draft) });
    commands.push(await prepare(stay, fn.id, 3, event.id, index === 0 ? a.token : b.token));
  }
  const race = await Promise.allSettled([
    bookingLinks(a.token, commands[0]),
    bookingLinks(b.token, commands[1]),
  ]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  const loser = race.find((r) => r.status === "rejected");
  assert(loser?.status === "rejected" && loser.reason.kind === "duplicate");
  const winner = events[race.findIndex((r) => r.status === "fulfilled")];
  const otherEvent = events[race.findIndex((r) => r.status === "rejected")];
  for (const rep of [a, b]) {
    assert.deepEqual(await availability(winner, 4, rep.token), { "Glass House": { kind: "held_here", ...hold } });
    assert.deepEqual(await availability(otherEvent, 3, rep.token), {
      "Glass House": { kind: "held_elsewhere", ...hold },
    });
  }
  assert.deepEqual(await bookingSnapshot(db, [stay]), originalBooking);
  await changeFunction(a.token, {
    eventId: winner.id,
    action: "delete",
    functionId: winner.functions[1].id,
    revision: 4,
  });
  const pending = await getEvent(a.client, winner.id);
  assert.equal(pending?.stage, "new_inquiry");
  assert(pending.follow_ups.some((f) => !f.completed_at));
  const read = async (revision: number) => {
    const data = await bookingLinks(a.token, { action: "list", event_id: winner.id, revision });
    assert("links" in data);
    return data;
  };
  const convert = {
    event_id: winner.id,
    revision: 5,
    review: (await read(5)).review,
    action: "convert",
    request_id: randomUUID(),
  };
  await assert.rejects(bookingLinks(outsider.token, convert), { code: "42501" });
  await bookingLinks(a.token, convert);
  const history = (await getEvent(a.client, winner.id))?.history;
  const { history: versions, historyCount } = await fetchLatestBooking(bookingId);
  await mutateBookingState({ ...versions[versions.length - 1], bookingId, status: "Confirmed" }, user, {
    expectedRevision: historyCount,
  });
  const promoted = await read(6);
  assert.deepEqual(await availability(otherEvent, 3), { "Glass House": { kind: "booked", bookingId: stay } });
  assert.deepEqual(await availability(winner, 6), { "Glass House": { kind: "booked", bookingId: stay } });
  assert.equal(promoted.links[0].booking?.status, "confirmed");
  assert.deepEqual(promoted.covered, [winner.functions[0].id]);
  assert.deepEqual((await getEvent(a.client, winner.id))?.history, history);
  console.log("Verified live venue availability, both reps, linked and unrelated holds, and Booking promotion");
}

// Exercise the actual stage writers and closure triggers together. The other
// event has the same staff and dates, so a broad close would fail this check.
async function verifyQuotedConversion(
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
  make: () => Promise<string>,
  reservation: (day: string, status: string, property: string) => Promise<string>,
  cancel: (id: string) => Promise<unknown>,
) {
  assert(a.staff && b.staff);
  const option = {
    ...plainOption(21000000, "Reception"),
    inclusions: "Valet and venue",
    deposit_terms: "Return at checkout",
  };
  const { event_id } = await createEvent(a.token, {
    ...input,
    request_id: randomUUID(),
    estimate_paise: option.amount_paise,
    quotes: putOption(undefined, option),
  });
  const unrelated = await make();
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
  const [r, w] = quoted.functions.map((f) => f.id);
  const hold = await reservation("2027-02-12", "preconfirmed", "bluehouse");
  const wedding = await reservation("2027-02-14", "confirmed", "glasshouse");
  const link = async (booking_id: string, fn: string, revision: number) => {
    const command = { event_id, booking_id, functions: [fn], revision, action: "preview" };
    const result = await bookingLinks(a.token, command);
    assert("proof" in result);
    const save = { ...command, action: "link", request_id: randomUUID(), proof: result.proof };
    await bookingLinks(a.token, save);
    return save;
  };
  const first = await link(hold, r, quoted.revision);
  const partial = await read();
  assert.equal(partial.stage, "quote_sent");
  assert.deepEqual(partial.follow_ups, initial.follow_ups);
  assert.deepEqual(
    (await plans()).map((p) => p.id),
    [appointment.appointment_id],
  );
  const final = await link(wedding, w, partial.revision);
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
  await cancel(hold);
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

// Queue both real writers behind the same event lock in a known order.
// The second connection can wait on the first waiter's tuple lock.
async function contend(
  db: Client,
  eventId: string,
  winner: () => Promise<unknown>,
  stale: () => Promise<unknown>,
  rejection: "stale" | "CR003",
) {
  async function queued(count: number) {
    const until = Date.now() + 5000;
    do {
      const result = await db.query(`
        with recursive waiting(pid) as (
          select pg_backend_pid()
          union
          select l.pid from pg_locks l join waiting w on w.pid=any(pg_blocking_pids(l.pid))
          where not l.granted
        ) select count(*)::integer - 1 as blocked from waiting`);
      if (result.rows[0].blocked >= count) return;
    } while (Date.now() < until);
    assert.fail("Expected both decision writers to contend on this event");
  }
  const attempts: Promise<unknown>[] = [];
  await db.query("begin");
  try {
    await db.query("select id from crm_events where id=$1 for update", [eventId]);
    for (const run of [winner, stale]) {
      attempts.push(run().catch((error) => error.kind ?? error.code ?? "unexpected"));
      await queued(attempts.length);
    }
  } finally {
    await db.query("rollback");
  }
  const [saved, rejected] = await Promise.all(attempts);
  assert(saved && typeof saved === "object" && "replayed" in saved && saved.replayed === false);
  assert.equal(rejected, rejection);
}
