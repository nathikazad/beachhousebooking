import type { QueryExecutor } from "../helper";
import { BookingError, type Coverage, type EventState } from "./bookingCoverage.server";
import { ended, type Link } from "./bookingLinks";

// A later Booking edit can have a different author. Attribute only the
// version that began the current status, and only to a known CRM staff ID.
async function statusActor(db: QueryExecutor, bookingId: string) {
  const {
    rows: [row],
  } = await db.query(
    `select s.id from public.bookings b
     cross join lateral (
       select v#>>'{updatedBy,id}' as author from unnest(b.json) with ordinality versions(v,n)
       where n=1 or lower(b.json[n-1]->>'status') is distinct from lower(v->>'status')
       order by n desc limit 1
     ) change
     join public.crm_staff s on s.auth_user_id::text=change.author
     where b.id=$1`,
    [bookingId],
  );
  return (row?.id ?? null) as string | null;
}

export function coverageLog(db: QueryExecutor, id: string, actor: string | null, revision: number) {
  const activity = (kind: string, fields: object) =>
    db.query(
      `insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
     values ($1,$2,$3,$4)`,
      [id, actor, kind, { ...fields, revision }],
    );
  const retire = async (link: Pick<Link, "id" | "booking">, functions: string[], released = false) => {
    if (!functions.length) return;
    const { rows } = await db.query(
      `update crm_private.booking_coverage set retired_at=clock_timestamp()
       where event_id=$1 and booking_id=$2 and function_id=any($3::uuid[]) and retired_at is null
       returning function_id`,
      [id, link.id, functions],
    );
    if (rows.length !== functions.length) throw new BookingError("changed");
    await activity(released ? "hold_released" : "booking_coverage_ended", {
      booking_id: link.id,
      source: released ? "crm" : "booking",
      function_ids: functions,
      status: released ? "inquiry" : link.booking?.status ?? null,
    });
  };
  return { activity, retire };
}

// Count functions, never reservation rows. Conflicting or incomplete mappings
// invalidate the snapshot as a whole. Nothing in it can authorize a release.
export function bookingSummary(links: Link[], total: number) {
  const seen = new Set<string>();
  let held = 0,
    confirmed = 0;
  for (const link of links) {
    if (!link.current.length || ended(link)) continue;
    if (link.booking?.inventory !== "verified") return null;
    for (const id of link.current) {
      if (seen.has(id) || !link.covered.includes(id)) return null;
      seen.add(id);
      if (link.booking.status === "confirmed") confirmed++;
      else if (link.booking.status === "preconfirmed") held++;
      else return null;
    }
  }
  if (seen.size > total) return null;
  return {
    held,
    confirmed,
    stage: confirmed ? "confirmed" : held ? "pre_confirmed" : null,
    full: total > 0 && confirmed === total,
  };
}

// Requires the event lock followed by its ordered Booking locks. A CRM
// command supplies its own revision. Passive refreshes only advance a
// revision when a verified fact or the review flag changes.
export async function projectBookings(
  db: QueryExecutor,
  id: string,
  event: EventState,
  coverage: Coverage,
  commandRevision?: number,
  actor: string | null = null,
  released: string[] = [],
  allowReview = false,
) {
  const revision = commandRevision ?? event.revision + 1;
  const retired: string[] = [];
  const authors = new Set<string | null>();
  const links = coverage.links.filter((link) => link.current.length);
  const summary = bookingSummary(links, coverage.functions.length);
  if (
    !summary ||
    (event.stage === "lost" && summary.stage) ||
    (!commandRevision && !links.length && (event.booking_stage || event.booking_review))
  ) {
    if (commandRevision && !allowReview) throw new BookingError("uncertain");
    if (!event.booking_review)
      await db.query(
        "update public.crm_events set booking_review=true, revision=$2, updated_at=clock_timestamp() where id=$1",
        [id, revision],
      );
    return;
  }

  const bookings = [];
  let changed = false;
  for (const link of links) {
    if (ended(link)) {
      const author = await statusActor(db, link.id);
      authors.add(author);
      await coverageLog(db, id, author, revision).retire(link, link.current);
      retired.push(link.id);
      continue;
    }
    const booking = {
      booking_id: link.id,
      status: link.booking!.status,
      function_ids: link.current,
    };
    bookings.push(booking);
    if (link.last_status !== booking.status) {
      await db.query(
        `update crm_private.booking_coverage set last_status=$3
        where event_id=$1 and booking_id=$2 and retired_at is null`,
        [id, link.id, booking.status],
      );
      if ((link.last_status ?? link.verified_status) === booking.status) continue;
      const author = await statusActor(db, link.id);
      authors.add(author);
      await coverageLog(db, id, author, revision).activity("booking_status_changed", {
        ...booking,
        previous_status: link.last_status ?? link.verified_status,
        source: "booking",
      });
      changed = true;
    }
  }
  const { stage, held, confirmed, full } = summary;
  if (
    !commandRevision &&
    !changed &&
    !retired.length &&
    !event.booking_review &&
    event.booking_stage === stage &&
    event.held_count === held &&
    event.confirmed_count === confirmed &&
    event.fully_confirmed === full
  )
    return;
  // Only a passive refresh closes work on behalf of Booking. A rep
  // removing the last open function is an explicit, attributed CRM action.
  if (!commandRevision && full && !event.fully_confirmed)
    await db.query("select set_config('crm.booking_closure',$1,true)", [id]);
  await db.query(
    `update public.crm_events set booking_stage=$2,held_count=$3,confirmed_count=$4,fully_confirmed=$5,
       booking_review=false,revision=$6,updated_by=coalesce($7,updated_by),updated_at=clock_timestamp() where id=$1`,
    [id, stage, held, confirmed, full, revision, actor],
  );
  const previous = event.booking_stage ?? event.stage;
  const next = stage ?? event.stage;
  const author = actor ?? (authors.size === 1 ? Array.from(authors)[0] : null);
  if (previous !== next)
    await coverageLog(db, id, author, revision).activity("stage_changed", {
      stage: next,
      previous_stage: previous,
      source: actor ? "crm" : "booking",
      bookings,
      retired_booking_ids: [...retired, ...released],
    });
}
