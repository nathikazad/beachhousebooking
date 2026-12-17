// Runs only on the disposable database created by scripts/crm-db.mjs.
import assert from "node:assert/strict";
import type { NextApiRequest, NextApiResponse } from "next";
import { Client } from "pg";
import bookingApi from "../src/pages/api/booking";
import { fetchUser, type User } from "../src/utils/lib/auth";
import {
  createPreconfirmedInTransaction, deleteBooking, mutateBookingState,
  releasePreconfirmedInTransaction, StaleBookingError,
} from "../src/utils/lib/booking";
import { BookingForm, defaultForm, Property } from "../src/utils/lib/bookingType";
import { bookingReadResult } from "../src/utils/lib/bookingRead";
import { fetchLatestBooking } from "../src/utils/lib/db";
import { QueryExecutor, withTransaction } from "../src/utils/lib/helper";
import { BookingConflictError } from "../src/utils/lib/occupancy";
import { staffFixtures } from "./crm-fixtures";
import { login } from "./crm-integration";

function stay(day: number, status: BookingForm["status"] = "Preconfirmed", property = Property.Castle): BookingForm {
  return {
    ...defaultForm(),
    status,
    client: { name: "Demo Booking Race", phone: "9000001000" },
    properties: [property],
    startDateTime: `2031-04-${day}T05:00:00.000Z`,
    endDateTime: `2031-04-${day}T09:00:00.000Z`,
    costs: [{ property, name: "Venue", amount: 1000 }],
    tax: 180,
  };
}

function paid(form: BookingForm, amount = 250): BookingForm {
  return {
    ...form,
    payments: [{ amount, dateTime: "2031-01-01T00:00:00.000Z", paymentMethod: "Cash" }],
    securityDeposit: { ...form.securityDeposit, originalSecurityAmount: 100, amountReturned: 10 },
  };
}

// Pause the real transaction at COMMIT until the second connection is known
// to be waiting on the first. No timing sleeps or assumed Promise order.
async function compete<T>(
  a: Client, b: Client,
  first: (db: QueryExecutor) => Promise<T>,
  second: () => Promise<unknown>,
) {
  const pid = (await b.query("select pg_backend_pid() as pid")).rows[0].pid;
  let pending: Promise<unknown> | undefined;
  const executor: QueryExecutor = {
    async query(sql, params) {
      if (sql === "COMMIT") {
        pending = second().catch(error => error);
        const deadline = Date.now() + 4000;
        while (!(await a.query(
          "select pg_backend_pid() = any(pg_blocking_pids($1)) as blocked", [pid],
        )).rows[0].blocked) {
          assert(Date.now() < deadline, "Second writer never waited on the first");
        }
      }
      return a.query(sql, params);
    },
  };
  const winner = await first(executor);
  assert(pending, "The first writer must own a transaction");
  return { winner, other: await pending };
}

// Compare whole rows (including child IDs and history), not just the visible totals.
async function records(db: Client, id: number) {
  const { rows } = await db.query(`
    select to_jsonb(b) - 'status' - 'json' - 'updated_at' as lead, b.status, to_jsonb(b.json) as history,
      (select jsonb_agg(c order by id) from booking_cost_items c where booking_id=b.id) as costs,
      (select jsonb_agg(p order by id) from booking_payments p where booking_id=b.id) as payments,
      (select jsonb_agg(d) from booking_security_deposits d where booking_id=b.id) as deposits,
      (select jsonb_agg(o order by id) from booking_occupancies o where booking_id=b.id) as periods
    from bookings b where b.id=$1`, [id]);
  return rows[0];
}

async function inventory(a: Client, b: Client, one: User, two: User) {
  for (const joinedFirst of [true, false]) {
    const day = joinedFirst ? 10 : 11;
    const joined = (db: QueryExecutor) =>
      withTransaction(tx => createPreconfirmedInTransaction(tx, stay(day), one), db);
    const standard = (db: QueryExecutor) => mutateBookingState(stay(day, "Confirmed"), two, { executor: db });
    const { winner, other } = await compete(a, b, joinedFirst ? joined : standard, () =>
      joinedFirst ? standard(b) : joined(b));
    assert(other instanceof BookingConflictError);
    assert.deepEqual(other.conflicts.map(c => c.bookingId), [winner.bookingId]);
    const adjacent = { ...stay(day), startDateTime: stay(day).endDateTime, endDateTime: `2031-04-${day}T10:00:00.000Z` };
    await mutateBookingState(adjacent, two, { executor: b });
  }

  // A different venue can commit while the first transaction holds Castle.
  await a.query("begin");
  const rolledBack = await createPreconfirmedInTransaction(a, paid(stay(12)), one);
  await mutateBookingState(stay(12, "Confirmed", Property.Bluehouse), two, { executor: b });
  assert.equal(await records(b, rolledBack.bookingId), undefined);
  await a.query("rollback");
  assert.equal(await records(b, rolledBack.bookingId), undefined);
  const retried = await mutateBookingState(paid(stay(12)), one, { executor: a });
  assert.equal((await records(b, retried.bookingId)).periods.length, 1);
  await assert.rejects(createPreconfirmedInTransaction(a, stay(13), one), { code: "25P01" });
  await a.query("begin isolation level repeatable read");
  await assert.rejects(createPreconfirmedInTransaction(a, stay(13), one), /READ COMMITTED/);
  await a.query("rollback");

  await a.query("begin");
  await createPreconfirmedInTransaction(a, stay(23), one);
  await b.query("begin");
  await b.query("set local lock_timeout='100ms'");
  await assert.rejects(createPreconfirmedInTransaction(b, stay(23), two), { code: "55P03" });
  await b.query("rollback");
  await a.query("rollback");
  const retry = await withTransaction(db => createPreconfirmedInTransaction(db, stay(23), two), b);
  assert.equal((await records(a, retry.bookingId)).periods.length, 1);

  const left = await mutateBookingState(stay(13), one, { executor: a });
  const right = await mutateBookingState(stay(14), two, { executor: b });
  const untouched = await records(a, right.bookingId);
  const target = stay(15);
  const event: BookingForm = {
    ...target, bookingId: left.bookingId, bookingType: "Event", properties: [], costs: [],
    events: [{
      eventName: "Dinner", eventId: 721, notes: "", numberOfGuests: 25,
      properties: [Property.Glasshouse, Property.Castle],
      startDateTime: target.startDateTime!, endDateTime: target.endDateTime!,
      valetService: false, djService: false, kitchenService: false,
      overNightStay: false, overNightGuests: 0, markForDeletion: false, costs: [], finalCost: 0,
    }],
  };
  const moves = await compete(a, b,
    executor => mutateBookingState(event, one, { executor, expectedRevision: 1 }),
    () => mutateBookingState({
      ...target, bookingId: right.bookingId, properties: [Property.Castle, Property.Glasshouse],
    }, two, { executor: b, expectedRevision: 1 }));
  assert(moves.other instanceof BookingConflictError);
  assert.equal(moves.other.conflicts.length, 2);
  assert.deepEqual(await records(a, right.bookingId), untouched);
  assert.equal((await records(b, left.bookingId)).periods.length, 2);
  await mutateBookingState(stay(13), two, { executor: b });
  await mutateBookingState({ ...event, notes: "Current edit" }, one, { executor: a, expectedRevision: 2 });
  assert.equal((await records(a, left.bookingId)).history.length, 3);
  console.log("Booking overlap in both orders, adjacent dates, independent venues, moves and retry passed");
}

async function revisions(a: Client, b: Client, one: User, two: User) {
  for (const confirmFirst of [true, false]) {
    const day = confirmFirst ? 16 : 17;
    const { bookingId } = await mutateBookingState(stay(day, "Inquiry"), one, { executor: a });
    const edited = { ...stay(day, "Inquiry"), bookingId, notes: "Current edit" };
    const confirmed = paid({ ...stay(day, "Confirmed"), bookingId });
    const race = await compete(a, b,
      executor => mutateBookingState(confirmFirst ? confirmed : edited, one, { executor, expectedRevision: 1 }),
      () => mutateBookingState(confirmFirst ? edited : confirmed, two, { executor: b, expectedRevision: 1 }));
    assert(race.other instanceof StaleBookingError);
    const saved = await records(b, bookingId);
    assert.equal(saved.history.length, 2);
    assert.equal(saved.status, confirmFirst ? "confirmed" : "inquiry");
    assert.equal(saved.lead.paid, confirmFirst ? 250 : 0);
    assert.equal(saved.periods?.length ?? 0, confirmFirst ? 1 : 0);
    assert.equal(saved.history[1].notes, confirmFirst ? "" : "Current edit");
    await assert.rejects(deleteBooking(bookingId, 1, b), StaleBookingError);
    await assert.rejects(mutateBookingState(edited, two, { executor: b }), StaleBookingError);
    assert.deepEqual(await records(a, bookingId), saved);
    const latest = (await fetchLatestBooking(bookingId, b)).history[0];
    const current = await compete(a, b,
      executor => mutateBookingState(paid({ ...latest, notes: "Latest" }, 400), one, {
        executor, expectedRevision: 2,
      }),
      () => deleteBooking(bookingId, 2, b));
    assert(current.other instanceof StaleBookingError);
    const winner = await records(a, bookingId);
    assert.equal(winner.lead.paid, 400);
    assert.equal(winner.history[2].notes, "Latest");
    await assert.rejects(mutateBookingState(latest, two, { executor: b, expectedRevision: 2 }), StaleBookingError);
    assert.deepEqual(await records(b, bookingId), winner);
    const removed = await compete(a, b,
      executor => deleteBooking(bookingId, 3, executor),
      () => mutateBookingState(latest, two, { executor: b, expectedRevision: 3 }));
    assert(removed.other instanceof StaleBookingError);
    assert.equal(await records(b, bookingId), undefined);
  }
  console.log("Booking confirmation vs edit, same-status payments, stale and current deletes passed");
}

async function releases(a: Client, b: Client, one: User, two: User) {
  for (const releaseFirst of [true, false]) {
    const day = releaseFirst ? 18 : 19;
    const { bookingId } = await mutateBookingState(paid(stay(day)), one, { executor: a });
    const before = await records(a, bookingId);
    const current = (await fetchLatestBooking(bookingId, a)).history[0];
    const confirmation = { ...current, status: "Confirmed" as const };
    const confirm = (executor: QueryExecutor) =>
      mutateBookingState(confirmation, one, { executor, expectedRevision: 1 });
    const release = (executor: QueryExecutor) =>
      withTransaction(db => releasePreconfirmedInTransaction(db, bookingId, 1, two), executor);

    // Simulate failure in the outer writer after the Booking operations.
    await assert.rejects(withTransaction(async db => {
      const result = await releasePreconfirmedInTransaction(db, bookingId, 1, two);
      assert.equal(result.calendarSync?.previousBooking?.status, "Preconfirmed");
      assert.equal(result.calendarSync?.desiredBooking?.status, "Inquiry");
      await createPreconfirmedInTransaction(db, stay(day), two);
      assert.deepEqual(await records(b, bookingId), before);
      throw new Error("Outer write failed");
    }, a), /Outer write failed/);
    assert.deepEqual(await records(b, bookingId), before);

    const race = await compete(a, b, releaseFirst ? release : confirm,
      () => releaseFirst ? confirm(b) : release(b));
    assert(race.other instanceof StaleBookingError);
    const after = await records(b, bookingId);
    assert.equal(after.history.length, 2);
    assert.deepEqual(after.history[0], before.history[0]);
    assert.equal(after.lead.paid, 250);
    assert.equal(after.lead.tax, 180);
    assert.equal(after.lead.outstanding, 930);
    await assert.rejects(withTransaction(
      db => releasePreconfirmedInTransaction(db, bookingId, 2, two), b,
    ), StaleBookingError);
    if (releaseFirst) {
      assert.equal(after.status, "inquiry");
      assert.equal(after.periods, null);
      for (const field of ["lead", "costs", "payments", "deposits"]) {
        assert(before[field]);
        assert.deepEqual(after[field], before[field]);
      }
      assert.deepEqual(after.history[1], {
        ...before.history[0], status: "Inquiry",
        updatedBy: { id: two.id, name: two.displayName }, updatedDateTime: after.history[1].updatedDateTime,
      });
      const replacement = await mutateBookingState(stay(day), two, { executor: b });
      await assert.rejects(confirm(a), StaleBookingError);
      await assert.rejects(mutateBookingState(confirmation, one, {
        executor: a, expectedRevision: 2,
      }), BookingConflictError);
      assert.equal((await records(a, replacement.bookingId)).periods.length, 1);
    } else {
      assert.equal(after.status, "confirmed");
      assert.equal(after.periods.length, 1);
    }
    assert.deepEqual(await records(b, bookingId), after);
  }

  // A releasing writer owns the old venue until the outer transaction commits.
  const { bookingId } = await mutateBookingState(stay(20), two, { executor: b });
  const reuse = await compete(a, b,
    executor => withTransaction(db => releasePreconfirmedInTransaction(db, bookingId, 1, one), executor),
    () => mutateBookingState(stay(20), two, { executor: b }));
  assert(!(reuse.other instanceof Error));
  assert.equal((await records(b, bookingId)).periods, null);

  // Version-one records hold financials inside the snapshot.
  const legacy = await mutateBookingState({ ...stay(21), costs: [], tax: 0 }, one, { executor: a });
  const embedded = { ...paid(stay(21)), encodingVersion: 1, paid: 250, totalCost: 1000 };
  await a.query("update bookings set json[1] = json[1] || $2::jsonb where id=$1", [legacy.bookingId, embedded]);
  const stored = (await records(a, legacy.bookingId)).history[0];
  await withTransaction(db => releasePreconfirmedInTransaction(db, legacy.bookingId, 1, two), a);
  const old = await records(b, legacy.bookingId);
  assert.deepEqual(old.history[0], stored);
  assert.deepEqual(old.history[1].payments, stored.payments);
  assert.deepEqual(old.history[1].securityDeposit, stored.securityDeposit);
  assert.equal(old.history[1].securityDeposit.originalSecurityAmount, 100);
  assert.equal(old.history[1].encodingVersion, 1);
  assert.equal(old.status, "inquiry");
  console.log("Booking release vs confirm, reuse, outer rollback, preserved lead and financial records passed");
}

async function request(method: "POST" | "DELETE", body: unknown, token?: string) {
  let code = 0;
  let json!: { error?: string; bookingId?: number; conflicts?: unknown[] };
  const res = {
    setHeader() {},
    status(value: number) { code = value; return this; },
    json(data: typeof json) { json = data; },
  };
  await bookingApi({
    method, body, headers: token ? { authorization: "Bearer " + token } : {},
  } as NextApiRequest, res as unknown as NextApiResponse);
  return { code, ...json };
}

type StaffSession = Awaited<ReturnType<typeof login>>;

async function editorRead(staff: StaffSession, bookingId: number) {
  const { data, error } = await staff.client.from("booking_current_details")
    .select("id,history,history_count,cost_items,payments,security_deposit").eq("id", bookingId).single();
  if (error) throw error;
  return bookingReadResult(data);
}

async function compatibility(a: Client, b: Client, creator: StaffSession, editor: StaffSession) {
  const first = creator.token;
  const second = editor.token;
  const inquiry = { ...stay(22, "Inquiry"), bookingType: "Event", costs: [], tax: 0 };
  const empty = await request("POST", inquiry, first);
  assert.equal(empty.code, 200);
  const inquiryBefore = await records(a, empty.bookingId!);
  for (const target of [{}, { bookingId: empty.bookingId, expectedRevision: 1 }]) {
    const invalid = await request("POST", { ...inquiry, ...target, status: "Preconfirmed" }, second);
    assert.equal(invalid.code, 400);
    assert.equal(invalid.error, "INVALID_BOOKING");
  }
  assert.deepEqual(await records(a, empty.bookingId!), inquiryBefore);
  const created = await request("POST", JSON.stringify(paid(stay(22))), first);
  assert.equal(created.code, 200);
  const bookingId = created.bookingId!;
  const { history: [booking], historyCount } = await editorRead(editor, bookingId);
  assert.equal(historyCount, 1);
  assert.equal(booking.paid, 250);
  assert.equal(booking.securityDeposit.originalSecurityAmount, 100);
  const before = await records(a, bookingId);
  // An inconsistent legacy status must never authorize a blind release.
  await a.query("BEGIN");
  try {
    await a.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [bookingId]);
    const user = await fetchUser(editor.staff!.auth_user_id, a);
    await assert.rejects(releasePreconfirmedInTransaction(a, bookingId, historyCount, user), StaleBookingError);
    assert.deepEqual(await records(a, bookingId), { ...before, status: "cancelled" });
  } finally {
    await a.query("ROLLBACK");
  }
  const body = { ...booking, bookingId, status: "Confirmed", notes: "Current" };
  const invalid = await request("POST", { ...body, expectedRevision: 1, status: "Cancelled" }, second);
  assert.equal(invalid.code, 400);
  assert.equal(invalid.error, "INVALID_BOOKING");
  // Use the real API timeout. Retry exactly the same draft and revision after rollback.
  await b.query("BEGIN");
  try {
    await b.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [bookingId]);
    const busy = await request("POST", { ...body, expectedRevision: historyCount }, second);
    assert.equal(busy.code, 503);
    assert.equal(busy.error, "BOOKING_BUSY");
    assert.deepEqual(await records(a, bookingId), before);
  } finally {
    await b.query("ROLLBACK");
  }
  const saved = await request("POST", JSON.stringify({ ...body, expectedRevision: historyCount }), second);
  assert.equal(saved.code, 200);
  const winner = await records(a, bookingId);
  assert(!("expectedRevision" in winner.history[1]));
  assert.equal(winner.history[1].createdBy.id, winner.history[0].createdBy.id);
  assert.notEqual(winner.history[1].updatedBy.id, winner.history[0].createdBy.id);
  for (const expectedRevision of [undefined, 1, 0, "2", null, 1.5, Number.MAX_SAFE_INTEGER]) {
    for (const method of ["POST", "DELETE"] as const) {
      const stale = await request(method, JSON.stringify({ ...body, expectedRevision }), first);
      assert.equal(stale.code, 409);
      assert.equal(stale.error, "BOOKING_STALE");
    }
  }
  const blocked = await request("POST", stay(22), first);
  assert.equal(blocked.code, 409);
  assert.equal(blocked.error, "BOOKING_CONFLICT");
  assert.equal(blocked.conflicts?.length, 1);
  for (const method of ["POST", "DELETE"] as const) {
    const denied = await request(method, { ...body, expectedRevision: 2 });
    assert.equal(denied.code, 401);
    assert.equal(denied.error, "UNAUTHORIZED");
  }
  assert.deepEqual(await records(a, bookingId), winner);
  const fresh = await editorRead(creator, bookingId);
  assert.equal(fresh.historyCount, 2);
  const updated = await request("POST", {
    ...fresh.history[0], bookingId, expectedRevision: fresh.historyCount, notes: "After reload",
  }, first);
  assert.equal(updated.code, 200);
  const latest = await editorRead(editor, bookingId);
  assert.equal(latest.historyCount, 3);
  assert.equal(latest.history[0].paid, 250);
  assert.equal(latest.history[0].securityDeposit.originalSecurityAmount, 100);
  assert.equal((await request("DELETE", { bookingId, expectedRevision: latest.historyCount }, second)).code, 200);
  assert.equal(await records(a, bookingId), undefined);
  console.log("Booking authenticated view/API, old clients, invalid periods, mismatched status, busy retry, stale revisions, conflict and delete passed");
}

export async function verifyBookingConcurrency(a: Client) {
  const url = process.env.DATABASE_URL!;
  assert.match(url, /^postgresql:\/\/postgres:[a-f0-9]{64}@127\.0\.0\.1:\d+\/postgres$/);
  assert.equal(process.env.DATABASE_POOLER_URL, url);
  assert.match(process.env.NEXT_PUBLIC_SUPABASE_URL!, /^http:\/\/127\.0\.0\.1:\d+$/);
  const b = new Client({ connectionString: url });
  await b.connect();
  try {
    const [first, second] = await Promise.all(staffFixtures.map(fixture => login(fixture.phone)));
    assert(first.staff && second.staff);
    const one = await fetchUser(first.staff.auth_user_id, a);
    const two = await fetchUser(second.staff.auth_user_id, b);
    assert.notEqual(one.id, two.id);
    await b.query("set statement_timeout='8s'");
    await inventory(a, b, one, two);
    await revisions(a, b, one, two);
    await releases(a, b, one, two);
    await compatibility(a, b, first, second);
    const overlap = await a.query(`
      select x.booking_id from booking_occupancies x join booking_occupancies y
        on x.booking_id < y.booking_id and x.property=y.property
       and x.starts_at < y.ends_at and y.starts_at < x.ends_at
      where x.starts_at >= '2031-04-10' and x.starts_at < '2031-04-24'`);
    assert.equal(overlap.rowCount, 0);
  } finally {
    await a.query("rollback");
    await b.end();
  }
}
