import { fetchUser, type User } from "../auth";
import type { BookingMutationResult, CalendarSyncPlan } from "../booking";
import type { BookingForm } from "../bookingType";
import type { QueryExecutor } from "../helper";
import { BookingConflictError } from "../occupancy";
import { mismatch, propertyName, type BookingList } from "./bookingLinks";
import {
  BookingError,
  checkReview,
  closeAttempt,
  readCoverage,
  replay,
  reservations,
  type EventState,
} from "./bookingCoverage.server";
import { asStaff } from "./events.server";
import { preconfirmedForm } from "./holdReview.server";
import { parseReservationCommand, type HoldReview, type Saved, type Uncommitted } from "./holds";
import { listReservations, reviewReservation } from "./reservationReview.server";
import { saveReservationChange } from "./reservationChanges.server";

type BookingOperations = {
  createPreconfirmedInTransaction: (
    db: QueryExecutor,
    form: BookingForm,
    user: User,
  ) => Promise<BookingMutationResult>;
  releasePreconfirmedInTransaction: (
    db: QueryExecutor,
    id: number,
    revision: number,
    user: User,
  ) => Promise<BookingMutationResult>;
};
type Response = { result: BookingList | HoldReview | Saved | Uncommitted; calendarSync?: CalendarSyncPlan };

async function currentUser(db: QueryExecutor, actor: string) {
  const {
    rows: [staff],
  } = await db.query(
    "select auth_user_id, display_name from public.crm_staff where id=$1 and active and auth_user_id=auth.uid()",
    [actor],
  );
  if (!staff) throw new BookingError("denied");
  const user = await fetchUser(staff.auth_user_id, db);
  return { ...user, displayName: user.displayName?.trim() || staff.display_name };
}

// A single checked-out connection owns the event, reservation changes,
// association, activity and replay receipt. Do not expose calendar plans to
// clients or schedule them before asStaff has committed the transaction.
export async function handleReservation(
  token: string,
  input: unknown,
  booking: BookingOperations,
): Promise<Response> {
  const request = parseReservationCommand(input);
  const checking = request.action === "reconcile";
  const command = checking ? request.decision : request;
  const { event_id: id } = command;
  const writing = "request_id" in command;
  const exclusive = writing || command.action === "removal_result";

  return asStaff(token, async (db) => {
    // Booking rechecks occupancy after taking its venue locks. A fixed
    // transaction snapshot could miss a competitor that just committed.
    const {
      rows: [settings],
    } = await db.query(
      "select current_setting('transaction_isolation') as isolation, set_config('lock_timeout','4s',true)",
    );
    if (exclusive && settings?.isolation !== "read committed") throw new BookingError("uncertain");
    const {
      rows: [event],
    }: { rows: EventState[] } = await db.query(
      `select stage,revision,public.crm_current_staff_id() as actor
       from public.crm_events where id=$1 ${exclusive ? "for no key update" : "for share"}`,
      [id],
    );
    if (!event) throw new BookingError("stale");
    if (command.action === "removal_result") {
      // On returning to the page we have only an opaque request ID. No
      // saved proof, draft or replayable decision is needed. A closed attempt
      // must never match another removal's history at the same revision.
      const {
        rows: [receipt],
      } = await db.query(
        `select r.revision from crm_private.booking_receipts r
         join public.crm_event_history h on h.event_id=r.event_id and h.actor_staff_id=r.actor_id
           and h.kind='stage_changed' and h.details->>'revision'=r.revision::text
           and h.details ? 'removed_function_id'
         where r.event_id=$1 and r.actor_id=$2 and r.request_id=$3 and r.fingerprint not like 'closed:%'`,
        [id, event.actor, command.reference_id],
      );
      if (receipt) return { result: { revision: receipt.revision, replayed: true } };
      return closeAttempt(db, event, command);
    }
    if (writing) {
      const saved = await replay(db, command, event.actor, checking);
      if (saved) return { result: saved };
    }
    if (event.revision !== command.revision) throw new BookingError("stale");

    const coverage = await readCoverage(db, id, event, writing);
    if (command.action === "list") return { result: await listReservations(db, id, event, coverage) };
    if (command.action === "remove_and_convert") {
      const { removal } = await listReservations(db, id, event, coverage);
      if (removal?.function_id !== command.function_id) throw new BookingError("changed");
      if (!removal.proof) throw new BookingError("uncertain");
      checkReview(command.proof, removal.proof);
      if (checking) return closeAttempt(db, event, command);
      return {
        result: await saveReservationChange(db, command, event, coverage, { action: "remove_and_convert" }),
      };
    }
    if (command.action === "reopen") {
      checkReview(command.review, coverage.review);
      if (event.stage !== "converted" || !coverage.functions.some((f) => !coverage.covered.includes(f.id)))
        throw new BookingError("stale");
      if (checking) return closeAttempt(db, event, command);
      return { result: await saveReservationChange(db, command, event, coverage, { action: "reopen" }) };
    }

    const { details, item, client, link } = await reviewReservation(db, command, event, coverage);
    if (!writing) return { result: details };
    // Only offer an explicit retry when all reviewed facts still hold and
    // the old attempt is guaranteed unable to commit.
    if (checking) return closeAttempt(db, event, command);

    const user = await currentUser(db, event.actor);
    if (command.action === "hold") {
      let mutation;
      try {
        const form = preconfirmedForm(details.periods[0], client);
        mutation = await booking.createPreconfirmedInTransaction(db, form, user);
      } catch (error) {
        if (error instanceof BookingConflictError) throw new BookingError("conflict");
        throw error;
      }
      if (!Number.isSafeInteger(mutation.bookingId) || mutation.bookingId <= 0)
        throw new BookingError("changed");
      const key = String(mutation.bookingId);
      const held = (await reservations(db, [key], false)).get(key);
      if (
        !held ||
        held.status !== "preconfirmed" ||
        held.inventory !== "verified" ||
        held.revision !== 1 ||
        held.periods.length !== 1 ||
        held.periods[0].name !== item.name ||
        held.periods[0].guests !== item.guests ||
        held.periods[0].properties.length !== item.venues.length ||
        !held.periods[0].properties.every((p) => item.venues.includes(propertyName(p))) ||
        Date.parse(held.periods[0].start) !== Date.parse(details.periods[0].start) ||
        Date.parse(held.periods[0].end) !== Date.parse(details.periods[0].end) ||
        mismatch(held, [client], [item])
      )
        throw new BookingError("changed");
      const result = await saveReservationChange(db, command, event, coverage, {
        action: "hold",
        booking: held,
        converts: details.converts,
      });
      return { result, calendarSync: mutation.calendarSync };
    }

    if (!link?.booking?.revision) throw new BookingError("changed");
    const mutation = await booking.releasePreconfirmedInTransaction(
      db,
      Number(link.id),
      link.booking.revision,
      user,
    );
    if (String(mutation.bookingId) !== link.id) throw new BookingError("changed");
    const released = (await reservations(db, [link.id], false)).get(link.id);
    if (
      !released ||
      released.status !== "inquiry" ||
      released.inventory !== "ended" ||
      released.revision !== link.booking.revision + 1 ||
      released.name !== link.booking.name ||
      released.phone !== link.booking.phone ||
      JSON.stringify(released.periods) !== JSON.stringify(link.booking.periods)
    )
      throw new BookingError("changed");
    const result = await saveReservationChange(db, command, event, coverage, {
      action: "release_hold",
      link,
    });
    return { result, calendarSync: mutation.calendarSync };
  });
}
