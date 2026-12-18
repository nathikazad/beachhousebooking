import type { QueryExecutor } from "../helper";
import { BookingError, hash, type Coverage, type EventState } from "./bookingCoverage.server";
import { type Link, type Reservation } from "./bookingLinks";
import { projectBookings, coverageLog } from "./reservationProjection.server";
import type { Decision } from "./holds";

// The only answer a new hold can collect is a missing guest count.
// Use the normal history writer under the same revision as the reservation.
async function saveGuests(
  db: QueryExecutor,
  id: string,
  revision: number,
  selected: string,
  guests: number | undefined,
) {
  if (guests === undefined) return;
  const { rows } = await db.query(
    `select crm_private.change_function_with_choices($1,$2,'edit',f.id,
       to_jsonb(f) || jsonb_build_object('guest_count',$4::integer)) as revision
     from public.crm_functions f where f.event_id=$1 and f.id=$3 and f.guest_count is null`,
    [id, revision, selected, guests],
  );
  if (rows[0]?.revision !== revision + 1) throw new BookingError("stale");
}

export async function saveReservationChange(
  db: QueryExecutor,
  command: Decision,
  event: EventState,
  coverage: Coverage,
  change: { action: "hold"; booking: Reservation } | { action: "release_hold"; link: Link },
) {
  const { actor } = event;
  const revision = event.revision + 1;
  const id = command.event_id;
  const { activity, retire } = coverageLog(db, id, actor, revision);
  for (const link of coverage.links) {
    if (link.current.length && link.booking?.inventory === "ended") {
      await retire(link, link.current);
      link.current = [];
    }
  }
  if (change.action === "hold" && command.action === "hold") {
    const { booking } = change;
    const { function_id: selected } = command;
    await saveGuests(db, id, event.revision, selected, command.fill.guest_count);
    await db.query(
      `insert into crm_private.booking_references
       (booking_id,event_id,verified_status,verified_by,details_hash,previous_stage,revision)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [booking.id, id, booking.status, actor, hash(booking), event.stage, revision],
    );
    const mapped = await db.query(
      `insert into crm_private.booking_coverage(event_id,booking_id,function_id,function_name,last_status)
       select event_id,$2,id,name,'preconfirmed' from public.crm_functions where event_id=$1 and id=$3 returning function_id`,
      [id, booking.id, selected],
    );
    if (mapped.rows.length !== 1) throw new BookingError("stale");
    const entry = {
      booking_id: booking.id,
      status: booking.status,
      function_ids: [selected],
    };
    await activity("hold_placed", entry);
    coverage.links.push({
      id: booking.id,
      booking,
      current: [selected],
      covered: [selected],
      functions: [selected],
      verified_status: "preconfirmed",
      last_status: "preconfirmed",
      names: {},
      retired: false,
    });
  } else if (change.action === "release_hold" && command.action === "release_hold") {
    await retire(change.link, change.link.current, true);
    change.link.current = [];
  } else throw new BookingError("invalid");

  await projectBookings(
    db,
    id,
    event,
    coverage,
    revision,
    actor,
    change.action === "release_hold" ? [change.link.id] : [],
  );
  await db.query(
    `insert into crm_private.booking_receipts(event_id,actor_id,request_id,fingerprint,revision)
     values ($1,$2,$3,$4,$5)`,
    [id, actor, command.request_id, hash(command), revision],
  );
  return { revision, replayed: false };
}
