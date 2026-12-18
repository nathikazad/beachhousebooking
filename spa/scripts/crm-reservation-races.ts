import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { QueryExecutor } from "../src/utils/lib/helper";
import {
  createPreconfirmedInTransaction,
  releasePreconfirmedInTransaction,
  mutateBookingState,
  StaleBookingError,
} from "../src/utils/lib/booking";
import { BookingConflictError } from "../src/utils/lib/occupancy";
import { fetchLatestBooking } from "../src/utils/lib/db";
import { bookingLinks } from "../src/utils/lib/crm/bookingLinks.server";
import { handleReservation } from "../src/utils/lib/crm/holds.server";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { preconfirmedForm } from "../src/utils/lib/crm/holdReview.server";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import type { Decision } from "../src/utils/lib/crm/holds";
import type { FixtureSession } from "./crm-integration";
import {
  actor,
  assertBookingState,
  inquiry,
  list,
  prepare,
  read,
  refresh,
  release,
  slots,
} from "./crm-reservation-fixtures";

// Require the second connection to be blocked on the first one in Postgres.
// A Promise.all that happens to run sequentially cannot pass this check.
export async function waitForWriters(db: QueryExecutor, count = 1) {
  const until = Date.now() + 5000;
  do {
    const result = await db.query(`with recursive waiting(pid) as (
        select pg_backend_pid()
        union
        select l.pid from pg_locks l join waiting w on w.pid=any(pg_blocking_pids(l.pid))
        where not l.granted
      ) select count(*)::integer - 1 as blocked from waiting`);
    if (result.rows[0].blocked >= count) return;
  } while (Date.now() < until);
  assert.fail("Expected reservation writers to contend on a database lock");
}

async function rejection(work: Promise<unknown>) {
  return work.then(
    () => undefined,
    (error: unknown) => error,
  );
}

// Reproduce the original request reaching the event lock after its result
// check. Queue both connections at the same row, in a known order. Repeated
// checks must give the same answer and the delayed write must be impossible.
export async function checkBeforeWrite(db: Client, rep: FixtureSession, decision: Decision) {
  const check = { action: "reconcile", decision };
  const lookup = () => bookingLinks(rep.token, check);
  await db.query("begin");
  let result, delayed;
  try {
    await db.query("select id from public.crm_events where id=$1 for update", [decision.event_id]);
    result = lookup().catch((error: unknown) => error);
    await waitForWriters(db);
    delayed = rejection(bookingLinks(rep.token, decision));
    await waitForWriters(db, 2);
  } finally {
    await db.query("rollback");
  }
  assert.deepEqual(await result, { committed: false });
  assert.equal(((await delayed) as { kind?: string })?.kind, "stale");
  assert.deepEqual(await lookup(), { committed: false });
}

export async function verifyReservationRaces(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
) {
  for (const [i, competitor] of Array.from(
    (["crm", "booking", "booking-first", "rollback"] as const).entries(),
  )) {
    const functions = slots("2031-09-1" + i, "2031-09-21");
    const first = await inquiry(a, input, functions);
    const other = await inquiry(b, input, functions);
    const { command, preview } = await prepare(a, first, 0);
    const competing = (await prepare(b, other, 0)).command;
    const form = preconfirmedForm(preview.periods[0], { name: "Demo Bride", phone: "9876543210" });
    const count = async () =>
      Number(
        (
          await db.query(
            "select count(*) from public.booking_occupancies where property='bluehouse' and starts_at=$1 and ends_at=$2",
            [form.startDateTime, form.endDateTime],
          )
        ).rows[0].count,
      );
    assert.equal(await count(), 0);
    let blocked: Promise<unknown> | undefined;
    if (competitor === "booking-first") {
      await asStaff(b.token, async (sql) => {
        await createPreconfirmedInTransaction(sql, form, actor(b));
        blocked = rejection(bookingLinks(a.token, command));
        await waitForWriters(sql);
      });
      assert.equal(((await blocked) as { kind?: string })?.kind, "conflict");
      assert.deepEqual(await read(a, first.id), first);
      assert.deepEqual((await list(a, first)).links, []);
    } else {
      let bookingId = 0;
      let savedCommand = command;
      let lookup: Promise<unknown> | undefined;
      const submitted = handleReservation(a.token, command, {
        async createPreconfirmedInTransaction(sql, reviewed, rep) {
          const placed = await createPreconfirmedInTransaction(sql, reviewed, rep);
          bookingId = placed.bookingId;
          if (competitor === "rollback") throw Error("stop after Booking insert");
          blocked = rejection(
            competitor === "crm" ? bookingLinks(b.token, competing) : mutateBookingState(form, actor(b)),
          );
          await waitForWriters(sql);
          // Opposite arrival order. A check queued behind a live write
          // must return its actual receipt, never close the successful key.
          lookup = bookingLinks(a.token, { action: "reconcile", decision: command }).catch((e: unknown) => e);
          await waitForWriters(sql, 2);
          return placed;
        },
        releasePreconfirmedInTransaction,
      });
      if (competitor === "rollback") {
        await assert.rejects(submitted, /stop after Booking insert/);
        assert(bookingId > 0);
        assert.equal((await db.query("select * from public.bookings where id=$1", [bookingId])).rowCount, 0);
        assert.equal(await count(), 0);
        assert.deepEqual(await read(a, first.id), first);
        assert.deepEqual((await list(a, first)).links, []);
        await checkBeforeWrite(db, a, command);
        assert.equal(await count(), 0);
        assert.deepEqual(await read(a, first.id), first);
        savedCommand = { ...command, request_id: randomUUID() };
        await bookingLinks(a.token, savedCommand);
      } else {
        const result = await submitted;
        assert.deepEqual(result.result, { revision: 2, replayed: false });
        assert.deepEqual(await lookup, { revision: 2, replayed: true });
        assert(blocked);
        const error = await blocked;
        if (competitor === "crm") assert.equal((error as { kind?: string })?.kind, "conflict");
        else assert(error instanceof BookingConflictError);
      }
      const held = await read(a, first.id);
      assertBookingState(held, "pre_confirmed", { held: 1, confirmed: 0 });
      assert.equal(held.history.filter((row) => row.kind === "hold_placed").length, 1);
      const linked = await list(a, held);
      assert.equal(linked.links.length, 1);
      assert.deepEqual(linked.covered, [first.functions[0].id]);
      assert.deepEqual(await bookingLinks(a.token, { action: "reconcile", decision: savedCommand }), {
        revision: 2,
        replayed: true,
      });
    }
    assert.equal(await count(), 1);
    assert.deepEqual(await read(b, other.id), other);
    assert.deepEqual((await list(b, other)).links, []);
  }
  for (const [i, first] of Array.from((["confirm", "release", "two releases"] as const).entries())) {
    const event = await inquiry(a, input, slots("2031-10-1" + i, "2031-10-22"));
    await bookingLinks(a.token, (await prepare(a, event, 0)).command);
    const held = await read(b, event.id);
    const linked = await list(a, held);
    const bookingId = Number(linked.links[0].id);
    const { history, historyCount } = await fetchLatestBooking(bookingId);
    const confirmed = { ...history[history.length - 1], bookingId, status: "Confirmed" as const };
    const confirm = () => mutateBookingState(confirmed, actor(b), { expectedRevision: historyCount });
    const one = (await release(a, held, 0)).command;
    const two = (await release(b, held, 0)).command;
    const remove = () => bookingLinks(a.token, one);
    const writers =
      first === "confirm"
        ? [confirm, remove]
        : first === "release"
          ? [remove, confirm]
          : [remove, () => bookingLinks(b.token, two)];
    const attempts: Promise<unknown>[] = [];
    await db.query("begin");
    try {
      await db.query("select id from public.bookings where id=$1 for update", [bookingId]);
      for (const write of writers) {
        attempts.push(rejection(write()));
        await waitForWriters(db, attempts.length);
      }
    } finally {
      await db.query("rollback");
    }
    const [winner, loser] = await Promise.all(attempts);
    assert.equal(winner, undefined);
    const latest = await refresh(a, event.id);
    const final = await list(b, latest);
    const state = await fetchLatestBooking(bookingId);
    assert.equal(state.historyCount, historyCount + 1);
    const occupants = (
      await db.query("select status from public.booking_occupancies where booking_id=$1", [bookingId])
    ).rows;
    if (first === "confirm") {
      assert.equal((loser as { kind?: string })?.kind, "changed");
      assertBookingState(latest, "confirmed", { held: 0, confirmed: 1 });
      assert.deepEqual(latest.follow_ups, held.follow_ups);
      assert(!latest.history.some((row) => row.kind === "hold_released"));
      assert.deepEqual(await refresh(b, event.id), latest);
      assert.deepEqual(final.covered, [held.functions[0].id]);
      assert.equal(final.links[0].booking?.status, "confirmed");
      assert.deepEqual(occupants, [{ status: "confirmed" }]);
    } else {
      if (first === "release") assert(loser instanceof StaleBookingError);
      else assert.equal((loser as { kind?: string })?.kind, "stale");
      assertBookingState(latest, "new_inquiry", { held: 0, confirmed: 0 });
      assert.equal(latest.revision, held.revision + 1);
      assert.equal(latest.history.filter((h) => h.kind === "hold_released").length, 1);
      assert.deepEqual(latest.follow_ups, held.follow_ups);
      assert.deepEqual(final.covered, []);
      assert.equal(final.links[0].booking?.status, "inquiry");
      assert.deepEqual(occupants, []);
      await mutateBookingState(
        preconfirmedForm((await prepare(b, latest, 0)).preview.periods[0], {
          name: "Demo Bride",
          phone: "9876543210",
        }),
        actor(b),
      );
      assert.equal((await list(a, latest)).availability?.[held.functions[0].id]["Blue House"].kind, "held");
    }
  }
  console.log(
    "Verified blocking CRM/Booking creates, both receipt arrival orders, two reps, failure rollback, both confirm/release orders, two releases and real slot reuse",
  );
}
