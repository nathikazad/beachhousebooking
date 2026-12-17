import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { mutateBookingState } from "../src/utils/lib/booking";
import { defaultForm, Property, type BookingForm } from "../src/utils/lib/bookingType";
import { fetchLatestBooking } from "../src/utils/lib/db";
import { bookingLinks } from "../src/utils/lib/crm/bookingLinks.server";
import { changeAppointment } from "../src/utils/lib/crm/appointments.server";
import { readAppointments } from "../src/utils/lib/crm/appointments";
import { changeFunction } from "../src/utils/lib/crm/functions.server";
import { functionDraft, functionInput } from "../src/utils/lib/crm/functions";
import { preconfirmedForm } from "../src/utils/lib/crm/holdReview.server";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import type { FixtureSession } from "./crm-integration";
import { checkBeforeWrite } from "./crm-reservation-races";
import {
  actor,
  bookingSnapshot,
  bookingStatus,
  inquiry,
  legacyLink,
  list,
  nextStep,
  prepare,
  read,
  release,
  slots,
  target,
} from "./crm-reservation-fixtures";

async function financials(db: Client, id: string) {
  return (
    await db.query(
      `select b.total_cost,b.paid,b.outstanding,b.tax,b.after_tax_total,b.client_view_id,
    (select jsonb_agg(c order by c.id) from public.booking_cost_items c where c.booking_id=b.id) as costs,
    (select jsonb_agg(p order by p.id) from public.booking_payments p where p.booking_id=b.id) as payments,
    (select to_jsonb(s) from public.booking_security_deposits s where s.booking_id=b.id) as deposit
    from public.bookings b where b.id=$1`,
      [id],
    )
  ).rows[0];
}

export async function verifyFullRelease(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
) {
  assert(a.staff && b.staff);
  const functions = slots("2031-06-12", "2031-06-14");
  const first = await inquiry(a, { ...input, notes: "Keep the original inquiry" }, [
    {
      ...functions[0],
      event_date: null,
      start_time: null,
      end_time: null,
      guest_count: null,
      notes: "Preserve the DJ request",
      choices: { ...functions[0].choices!, venues: [], dj: "yes", service_notes: "Private notes" },
    },
    functions[1],
  ]);
  const [r, w] = first.functions.map((f) => f.id);
  assert.equal((await list(a, first)).actions?.[r], "complete");
  const fill = {
    event_date: "2031-06-12",
    start_time: "10:00",
    end_time: "16:00",
    venues: ["Blue House" as const, "Meadow Lane" as const],
    guest_count: 0,
  };
  const prepared = await prepare(a, first, 0, fill);
  for (const venues of [["Annex"], ["Daffodil"], ["Blue House", "Daffodil"]] as const) {
    const unsupported = { ...fill, venues: [...venues] };
    await assert.rejects(prepare(a, first, 0, unsupported), {
      kind: "uncertain",
    });
    await assert.rejects(bookingLinks(a.token, { ...prepared.command, fill: unsupported }), {
      kind: "uncertain",
    });
  }
  assert.equal(prepared.preview.periods[0].functions[0].guests, 0);
  assert.deepEqual(await read(a, first.id), first);
  await assert.rejects(bookingLinks(a.token, { ...prepared.command, fill: { ...fill, guest_count: 40 } }), {
    kind: "changed",
  });
  await bookingLinks(a.token, prepared.command);
  const partial = await read(b, first.id);
  assert.equal(partial.revision, first.revision + 1);
  assert.equal(partial.stage, "new_inquiry");
  assert.equal(partial.functions[0].guest_count, 0);
  assert.equal(partial.functions[0].notes, "Preserve the DJ request");
  assert.equal(partial.functions[0].choices?.dj, "yes");
  assert.equal(partial.functions[0].choices?.service_notes, "Private notes");
  assert.deepEqual(partial.functions[0].choices, { ...first.functions[0].choices, venues: fill.venues });
  assert.deepEqual(partial.functions[1], first.functions[1]);
  assert.deepEqual(partial.follow_ups, first.follow_ups);
  const { links, availability } = await list(b, partial);
  assert.equal(links.length, 1);
  assert.deepEqual(links[0].current, [r]);
  for (const venue of fill.venues) assert.equal(availability?.[r][venue].kind, "held_here");
  const firstId = links[0].id;
  const number = Number(firstId);
  const { history, historyCount } = await fetchLatestBooking(number);
  const initial = history[history.length - 1];
  assert.equal(initial.status, "Preconfirmed");
  assert.equal(initial.events[0].numberOfGuests, 0);
  assert(!JSON.stringify(history).includes("Private notes"));
  const early = await release(b, partial, 0);
  assert.equal(early.preview.reopens, false);
  // A real Booking edit leaves the actor who began this hold unchanged.
  await mutateBookingState(
    {
      ...initial,
      bookingId: number,
      notes: "Private Booking note",
      totalCost: 12000,
      paid: 3000,
      payments: [{ paymentMethod: "Cash", dateTime: "2030-10-11T04:30:00Z", amount: 3000 }],
      securityDeposit: { ...initial.securityDeposit, originalSecurityAmount: 5000 },
      events: initial.events.map((e) => ({
        ...e,
        finalCost: 12000,
        costs: [{ name: "Venue", amount: 12000, property: Property.Bluehouse }],
      })),
    },
    actor(b),
    { expectedRevision: historyCount },
  );
  await assert.rejects(bookingLinks(b.token, early.command), { kind: "changed" });
  const updated = await list(a, partial);
  assert(!JSON.stringify(updated).includes("Private Booking note"));
  assert.deepEqual(updated.availability, availability);
  const before = await financials(db, firstId);
  assert(before.costs?.length > 0 && before.payments?.length === 1 && Number(before.deposit.amount) === 5000);
  const second = await prepare(a, partial, 1);
  assert(second.preview.converts);
  await bookingLinks(a.token, second.command);
  const converted = await read(a, first.id);
  const current = await list(b, converted);
  const sibling = current.links[1].id;
  const unrelated = await bookingSnapshot(db, [sibling]);
  const { command, preview } = await release(b, converted, 0);
  assert(preview.reopens);
  assert.equal(preview.periods.length, 1);
  assert.deepEqual(preview.periods[0].venues.slice().sort(), fill.venues.slice().sort());
  const beforeRelease = await bookingSnapshot(db, [firstId]);
  const decision = { ...command, reopen: nextStep(b, converted) };
  await assert.rejects(bookingLinks(outsider.token, decision), { code: "42501" });
  await assert.rejects(bookingLinks(a.token, decision), { kind: "changed" });
  await assert.rejects(bookingLinks(b.token, command), { kind: "invalid" });
  await assert.rejects(bookingLinks(b.token, { ...decision, function_id: w }), { kind: "changed" });
  // A bad next step fails after Booking's status append. Both the append
  // and all coverage changes must disappear on rollback.
  await assert.rejects(
    bookingLinks(b.token, {
      ...decision,
      reopen: { ...decision.reopen, item: { ...decision.reopen.item, recipient_contact_id: randomUUID() } },
    }),
    { code: "23503" },
  );
  assert.deepEqual(await read(b, first.id), converted);
  assert.deepEqual(await bookingSnapshot(db, [firstId]), beforeRelease);
  assert.deepEqual(await list(b, converted), current);
  await checkBeforeWrite(db, b, { ...decision, request_id: randomUUID() });
  assert.deepEqual(await read(a, first.id), converted);
  assert.deepEqual(await bookingSnapshot(db, [firstId]), beforeRelease);
  assert.deepEqual(await financials(db, firstId), before);
  const check = { action: "reconcile", decision };
  const attempts = await Promise.all([bookingLinks(b.token, decision), bookingLinks(b.token, decision)]);
  assert.equal(attempts.filter((x) => "replayed" in x && x.replayed).length, 1);
  assert.deepEqual(await bookingLinks(b.token, check), { revision: converted.revision + 1, replayed: true });
  const opened = await read(a, first.id);
  assert.equal(opened.stage, "new_inquiry");
  assert.equal(opened.owner_staff_id, b.staff.id);
  assert.deepEqual(opened.functions, converted.functions);
  assert.deepEqual(opened.contacts, converted.contacts);
  assert.equal(opened.notes, "Keep the original inquiry");
  assert.deepEqual(
    opened.follow_ups.filter((row) => !row.completed_at).map((row) => row.note),
    ["Replace the Reception hold"],
  );
  assert.deepEqual(
    opened.follow_ups.filter((row) => row.closed_by_event),
    converted.follow_ups,
  );
  assert.deepEqual(opened.history.slice(0, converted.history.length), converted.history);
  const ended = opened.history.filter((row) => row.kind === "hold_released");
  assert.equal(ended.length, 1);
  assert.equal(ended[0].actor_staff_id, b.staff.id);
  assert(ended[0].occurred_at);
  assert.equal(opened.history.filter((row) => row.kind === "quote_sent").length, 0);
  const review = await list(a, opened);
  assert.equal(review.links[0].booking?.status, "inquiry");
  assert.equal(review.links[0].booking?.inventory, "ended");
  assert.deepEqual(review.covered, [w]);
  for (const venue of fill.venues) assert.equal(review.availability?.[r][venue].kind, "available");
  assert.equal(review.availability?.[w]["Glass House"].kind, "held_here");
  assert.deepEqual(await bookingSnapshot(db, [sibling]), unrelated);
  assert.deepEqual(await financials(db, firstId), before);
  const [after] = await bookingSnapshot(db, [firstId]);
  assert.deepEqual(after.json.slice(0, -1), beforeRelease[0].json);
  assert.equal(after.json.at(-1).status, "Inquiry");
  assert.equal(after.json.at(-1).notes, "Private Booking note");
  assert.equal(after.json.at(-1).updatedBy.id, b.staff.auth_user_id);
  assert.equal(
    (await db.query("select * from public.booking_occupancies where booking_id=$1", [firstId])).rowCount,
    0,
  );
  console.log(
    "Verified missing details, protected financials and history, consent, rollback, release, retry and scoped reopening",
  );
}

// Seed the CRM mapping only for the legacy cases. Booking creates every
// existing reservation through its normal writer. No test edits inventory.
export async function verifyLegacyReservations(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
) {
  assert(a.staff && b.staff);
  const user = actor(a);
  const day = "2031-07-12";
  const start = day + "T04:30:00.000Z",
    end = day + "T15:00:00.000Z";
  const client = { name: "Demo Bride", phone: "9876543210" };
  const stayForm: BookingForm = {
    ...defaultForm(),
    client,
    status: "Preconfirmed",
    properties: [Property.Glasshouse],
    startDateTime: start,
    endDateTime: end,
    totalCost: 12000,
    costs: [{ name: "Venue", property: Property.Glasshouse, amount: 12000 }],
  };
  const stay = String((await mutateBookingState(stayForm, user)).bookingId);
  const functions = slots(day, "2031-07-14");
  const other = await inquiry(a, input, functions);
  const edit = { eventId: other.id, action: "edit", functionId: other.functions[0].id };
  const draft = functionDraft(other.functions[0]);
  draft.choices.venues = ["Blue House", "Glass House", "Annex"];
  await changeFunction(a.token, { ...edit, revision: 1, value: functionInput(draft) });
  const edited = await read(a, other.id);
  await assert.rejects(list(b, other), { kind: "stale" });
  await assert.rejects(list(outsider, edited), { code: "42501" });
  const details = await list(b, edited);
  const hold = { holder: user.displayName, start, end };
  assert.deepEqual(details.availability?.[edit.functionId], {
    "Blue House": { kind: "available" },
    "Glass House": { kind: "held", ...hold },
    Annex: { kind: "unsupported" },
  });
  assert.equal(details.actions?.[edit.functionId], undefined);
  assert.deepEqual(details.links, []);
  await assert.rejects(release(a, edited, 0), { kind: "changed" });
  const before = await bookingSnapshot(db, [stay]);
  // A saved date-only association may display one unambiguous live period.
  const mapped = await inquiry(a, input, [{ name: "Visit", event_date: day }, functions[1]]);
  await legacyLink(db, a, mapped, stay, [0]);
  for (const rep of [a, b]) {
    const own = await list(rep, mapped);
    const fid = mapped.functions[0].id;
    assert.deepEqual(own.availability?.[fid]["Glass House"], { kind: "held_here", ...hold });
    assert.equal(own.actions?.[fid], "release_hold");
    assert.deepEqual(own.linkedPeriods?.[fid]?.venues, ["Glass House"]);
    assert.deepEqual((await list(rep, edited)).availability?.[edit.functionId]["Glass House"], {
      kind: "held_elsewhere",
      ...hold,
    });
  }
  assert.deepEqual(await bookingSnapshot(db, [stay]), before);
  const openRelease = await release(a, mapped, 0);
  await bookingStatus(b, stay, "Confirmed");
  await assert.rejects(bookingLinks(a.token, openRelease.command), { kind: "changed" });
  const promoted = await list(a, mapped);
  assert.deepEqual(promoted.covered, [mapped.functions[0].id]);
  assert.deepEqual(promoted.availability?.[mapped.functions[0].id]["Glass House"], {
    kind: "booked",
    bookingId: stay,
  });
  assert.deepEqual((await list(b, edited)).availability?.[edit.functionId]["Glass House"], {
    kind: "booked",
    bookingId: stay,
  });
  assert.deepEqual((await read(a, mapped.id)).history, mapped.history);

  // A Stay occupies both venues on both days. Each date and each venue
  // occurs in the CRM mapping, but only two of the four pairs are covered.
  const crossed = await inquiry(a, input, slots("2031-07-17", "2031-07-18"));
  const shared = await mutateBookingState(
    {
      ...stayForm,
      properties: [Property.Bluehouse, Property.Glasshouse],
      startDateTime: "2031-07-17T04:30:00.000Z",
      endDateTime: "2031-07-18T13:00:00.000Z",
    },
    user,
  );
  const sharedId = String(shared.bookingId);
  await legacyLink(db, a, crossed, sharedId, [0, 1]);
  const original = await bookingSnapshot(db, [sharedId]);
  const inventory = async () =>
    (
      await db.query("select * from public.booking_occupancies where booking_id=$1 order by property", [
        sharedId,
      ])
    ).rows;
  const occupied = await inventory();
  assert.equal(occupied.length, 2);
  const partialMap = await list(b, crossed);
  assert.deepEqual(partialMap.covered.slice().sort(), crossed.functions.map((f) => f.id).sort());
  for (const [index, item] of Array.from(crossed.functions.entries())) {
    assert.equal(partialMap.actions?.[item.id], undefined);
    await assert.rejects(release(b, crossed, index), { kind: "scope" });
    await assert.rejects(
      bookingLinks(b.token, {
        ...target(crossed),
        action: "release_hold",
        function_id: item.id,
        request_id: randomUUID(),
        proof: "a".repeat(64),
      }),
      { kind: "scope" },
    );
  }
  assert.deepEqual(await inventory(), occupied);
  assert.deepEqual(await bookingSnapshot(db, [sharedId]), original);
  assert.deepEqual(await read(a, crossed.id), crossed);

  // A single old Booking may span multiple dates. The preview must name
  // every requested function, and an unmapped extra period blocks release.
  for (const complete of [true, false]) {
    const dates = complete ? ["2031-07-21", "2031-07-22"] : ["2031-07-24", "2031-07-25"];
    const event = await inquiry(a, input, slots(dates[0], dates[1]));
    const holds = await Promise.all([prepare(a, event, 0), prepare(a, event, 1)]);
    const forms = holds.map((x) => preconfirmedForm(x.preview.periods[0], client));
    const form = {
      ...forms[0],
      properties: [Property.Bluehouse, Property.Glasshouse],
      events: forms.flatMap((f) => f.events),
      endDateTime: forms[1].endDateTime,
      numberOfEvents: 2,
    };
    const bookingId = String((await mutateBookingState(form, user)).bookingId);
    await legacyLink(db, a, event, bookingId, complete ? [0, 1] : [0]);
    const linked = await list(a, event);
    const original = await bookingSnapshot(db, [bookingId]);
    if (!complete) {
      assert.equal(linked.actions?.[event.functions[0].id], undefined);
      await assert.rejects(release(a, event, 0), { kind: "scope" });
      assert.deepEqual(await bookingSnapshot(db, [bookingId]), original);
      continue;
    }
    const { preview, command } = await release(b, event, 1);
    assert.deepEqual(
      preview.periods,
      holds.flatMap((h) => h.preview.periods),
    );
    assert.equal(preview.reopens, false);
    assert.deepEqual(await bookingSnapshot(db, [bookingId]), original);
    await bookingLinks(b.token, command);
    const open = await read(a, event.id);
    assert.equal(open.stage, "new_inquiry");
    assert.deepEqual(open.follow_ups, event.follow_ups);
    assert.deepEqual(open.functions, event.functions);
    const once = await list(a, open);
    assert.deepEqual(once.covered, []);
    assert.deepEqual(once.links[0].current, []);
    assert.equal(once.links[0].booking?.status, "inquiry");
    for (const f of open.functions) assert.equal(once.actions?.[f.id], "hold");
  }

  // A missing historical row must not provide coverage. Replacing it keeps
  // its number and original function name in the history without deletion.
  const absent = await inquiry(a, input, slots("2031-07-27", "2031-07-28"));
  await legacyLink(db, a, absent, "9223372036854775807", [0]);
  const missing = await list(a, absent);
  assert.deepEqual(missing.covered, []);
  assert.equal(missing.links[0].booking, null);
  await assert.rejects(release(a, absent, 0), { kind: "changed" });
  const removed = absent.functions[0].id;
  await changeFunction(a.token, { action: "delete", eventId: absent.id, revision: 1, functionId: removed });
  const deleted = await read(a, absent.id);
  const retained = await list(a, deleted);
  assert(retained.links[0].retired);
  assert.equal(retained.links[0].names[removed], "Reception");
  assert.equal(deleted.stage, "new_inquiry");
  await changeFunction(a.token, {
    action: "restore",
    eventId: absent.id,
    revision: deleted.revision,
    functionId: removed,
  });
  const restored = await read(a, absent.id);
  assert.deepEqual(restored.functions, absent.functions);
  await bookingLinks(a.token, (await prepare(a, restored, 0)).command);
  const replacement = await read(a, absent.id);
  const reheld = await list(a, replacement);
  assert.deepEqual(reheld.covered, [removed]);
  assert.equal(reheld.links.length, 2);
  const reservation = reheld.links[1].id;
  const beforeGuests = await bookingSnapshot(db, [reservation]);
  const changed = functionDraft(replacement.functions[0]);
  changed.guest_count = "135";
  await changeFunction(b.token, {
    action: "edit",
    eventId: absent.id,
    revision: replacement.revision,
    functionId: removed,
    value: functionInput(changed),
  });
  const revised = await read(a, absent.id);
  const revisedList = await list(a, revised);
  assert.equal(revised.functions[0].guest_count, 135);
  assert.deepEqual(revisedList.bookingGuests, { [removed]: 120 });
  assert.deepEqual(revisedList.covered, [removed]);
  assert.deepEqual(revised.follow_ups, replacement.follow_ups);
  assert.equal(revised.stage, "new_inquiry");
  assert.deepEqual((await release(a, revised, 0)).preview.periods[0].functions, [
    { id: removed, name: "Reception", guests: 135, bookingGuests: 120 },
  ]);
  assert.deepEqual(await bookingSnapshot(db, [reservation]), beforeGuests);
  console.log(
    "Verified Stay, unmapped venues, old links, multiple dates, missing reservations, protected scope and scoped Undo",
  );
}

export async function verifyConversionRemoval(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
) {
  assert(a.staff && b.staff);
  const event = await inquiry(a, input, slots("2031-08-12", "2031-08-14"));
  await changeAppointment(a.token, {
    event_id: event.id,
    operation: "schedule",
    scheduled_at: "2099-08-12T10:00:00+05:30",
    request_id: randomUUID(),
    note: "Retain until confirmed",
  });
  const active = await read(a, event.id);
  await bookingLinks(a.token, (await prepare(a, active, 0)).command);
  const partial = await read(a, event.id);
  const [held, remaining] = partial.functions;
  const review = await list(a, partial);
  const id = review.links[0].id;
  assert.equal(review.removal?.function_id, remaining.id);
  assert(review.removal.proof);
  const remove = {
    ...target(partial),
    action: "remove_and_convert" as const,
    function_id: review.removal.function_id,
    proof: review.removal.proof,
    request_id: randomUUID(),
  };
  await assert.rejects(
    changeFunction(a.token, {
      action: "delete",
      eventId: event.id,
      revision: partial.revision,
      functionId: remaining.id,
    }),
    { code: "CR003" },
  );
  await assert.rejects(bookingLinks(outsider.token, remove), { code: "42501" });
  await assert.rejects(bookingLinks(b.token, remove), { kind: "changed" });
  await checkBeforeWrite(db, a, { ...remove, request_id: randomUUID() });
  assert.deepEqual(
    await bookingLinks(a.token, { action: "reconcile", decision: { ...remove, request_id: randomUUID() } }),
    {
      committed: false,
    },
  );
  assert.deepEqual(await read(a, event.id), partial);
  assert.equal((await readAppointments(b.client, event.id)).length, 1);
  await bookingStatus(b, id, "Confirmed");
  await assert.rejects(bookingLinks(a.token, remove), { kind: "changed" });
  assert.deepEqual(await read(a, event.id), partial);
  const current = await list(a, partial);
  assert(current.removal?.proof);
  const next = { ...remove, proof: current.removal.proof, request_id: randomUUID() };
  const result = { action: "removal_result", event_id: event.id, reference_id: next.request_id };
  const before = await bookingSnapshot(db, [id]);
  await bookingLinks(a.token, next);
  const saved = { revision: partial.revision + 1, replayed: true };
  assert.deepEqual(await bookingLinks(a.token, result), saved);
  assert.deepEqual(await bookingLinks(a.token, next), saved);
  assert.deepEqual(await bookingLinks(b.token, result), { committed: false });
  // A closed request at the actual conversion revision must not be mistaken
  // for the successful receipt by the history join on a subsequent check.
  const unrelated = { ...result, reference_id: randomUUID() };
  for (let i = 0; i < 2; i++) assert.deepEqual(await bookingLinks(a.token, unrelated), { committed: false });
  const converted = await read(a, event.id);
  assert.equal(converted.stage, "converted");
  assert.equal(converted.revision, partial.revision + 1);
  assert.deepEqual(converted.functions, [held]);
  assert.deepEqual(converted.contacts, partial.contacts);
  assert(converted.follow_ups.every((f) => f.closed_by_event && f.completed_at));
  assert.equal((await readAppointments(a.client, event.id)).length, 0);
  for (const kind of ["stage_changed", "follow_ups_closed", "visits_closed", "function_deleted"]) {
    const rows = converted.history.filter((h) => h.kind === kind);
    assert.equal(rows.length, 1, kind);
    assert.equal(rows[0].actor_staff_id, a.staff.id);
    assert.equal((rows[0].details as { revision: number }).revision, converted.revision);
  }
  const change = converted.history.find((h) => h.kind === "stage_changed")!;
  assert.deepEqual((change.details as { bookings: unknown[] }).bookings, [
    { booking_id: id, status: "confirmed", function_ids: [held.id] },
  ]);
  assert.deepEqual(await bookingSnapshot(db, [id]), before);
  await assert.rejects(
    changeFunction(a.token, {
      action: "restore",
      eventId: event.id,
      revision: converted.revision,
      functionId: remaining.id,
    }),
    { code: "23514" },
  );
  assert.deepEqual(await read(b, event.id), converted);
  console.log(
    "Verified reviewed last removal, changed coverage, one conversion, one closure and staff-scoped receipt",
  );
}
