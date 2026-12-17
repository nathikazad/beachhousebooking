import type { QueryExecutor } from "../helper";
import { BookingError, hash, type Coverage, type EventState } from "./bookingCoverage.server";
import { ended, type Link, type Reservation } from "./bookingLinks";
import { isOpenStage } from "./contracts";
import { functionChoices } from "./functionChoices";
import type { Decision, MissingDetails } from "./holds";

async function previousStage(db: QueryExecutor, id: string, fallback?: string) {
  const {
    rows: [last],
  } = await db.query(
    `select details->>'previous_stage' as stage from public.crm_event_history
     where event_id=$1 and kind='stage_changed' and details->>'stage'='converted'
     order by occurred_at desc,id desc limit 1`,
    [id],
  );
  const stage = last?.stage ?? fallback;
  if (!stage || !isOpenStage(stage)) throw new BookingError("stale");
  return stage;
}

// Merge only the missing answers with the locked function. Reuse its usual
// edit operation and audit record, leaving services, stays and notes intact.
// The event and its hold share this single new revision.
async function fillFunction(
  db: QueryExecutor,
  id: string,
  revision: number,
  selected: string,
  fill: MissingDetails,
) {
  if (!Object.keys(fill).length) return;
  const { venues, ...schedule } = fill;
  const { rows } = await db.query(
    `select crm_private.change_function_with_choices($1,$2,'edit',f.id,
       to_jsonb(f) || $4::jsonb || case when $5::text[] is null then '{}'::jsonb else
         jsonb_build_object('choices',coalesce(crm_private.choice_fields(c),$6::jsonb)
           || jsonb_build_object('venues',$5::text[])) end
      ) as revision
     from public.crm_functions f left join public.crm_function_choices c on c.function_id=f.id
     where f.event_id=$1 and f.id=$3`,
    [id, revision, selected, schedule, venues ?? null, functionChoices()],
  );
  if (rows[0]?.revision !== revision + 1) throw new BookingError("stale");
}

type Change =
  | { action: "hold"; booking: Reservation; converts: boolean }
  | { action: "remove_and_convert" }
  | { action: "release_hold"; link: Link }
  | { action: "reopen" };

export function coverageLog(db: QueryExecutor, id: string, actor: string, revision: number) {
  const activity = (kind: string, fields: object) =>
    db.query(
      `insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
     values ($1,$2,$3,$4)`,
      [id, actor, kind, { ...fields, revision }],
    );
  const retired: string[] = [];
  const retire = async (link: Pick<Link, "id" | "booking">, functions: string[], released = false) => {
    if (!functions.length) return;
    const { rows } = await db.query(
      `update crm_private.booking_coverage set retired_at=clock_timestamp()
       where event_id=$1 and booking_id=$2 and function_id=any($3::uuid[]) and retired_at is null
       returning function_id`,
      [id, link.id, functions],
    );
    if (rows.length !== functions.length) throw new BookingError("changed");
    retired.push(link.id);
    await activity(released ? "hold_released" : "booking_coverage_ended", {
      booking_id: link.id,
      function_ids: functions,
      status: released ? "inquiry" : link.booking?.status ?? null,
    });
  };
  return { activity, retire, retired };
}

export async function saveReservationChange(
  db: QueryExecutor,
  command: Decision,
  event: EventState,
  coverage: Coverage,
  change: Change,
) {
  const { actor } = event;
  const revision = event.revision + 1;
  const id = command.event_id;
  const { activity, retire, retired } = coverageLog(db, id, actor, revision);
  const bookings = coverage.links
    .filter(
      (link) => link.covered.length && !(change.action === "release_hold" && link.id === change.link.id),
    )
    .map((link) => ({ booking_id: link.id, status: link.booking?.status, function_ids: link.covered }));
  let stage = event.stage;

  if (change.action === "hold" && command.action === "hold") {
    const { booking } = change;
    const { function_id: selected } = command;
    for (const link of coverage.links) {
      if (link.current.includes(selected) && ended(link)) await retire(link, [selected]);
    }
    await fillFunction(db, id, event.revision, selected, command.fill);
    await db.query(
      `insert into crm_private.booking_references
       (booking_id,event_id,verified_status,verified_by,details_hash,previous_stage,revision)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [booking.id, id, booking.status, actor, hash(booking), event.stage, revision],
    );
    const mapped = await db.query(
      `insert into crm_private.booking_coverage(event_id,booking_id,function_id,function_name)
       select event_id,$2,id,name from public.crm_functions where event_id=$1 and id=$3 returning function_id`,
      [id, booking.id, selected],
    );
    if (mapped.rows.length !== 1) throw new BookingError("stale");
    const entry = { booking_id: booking.id, status: booking.status, function_ids: [selected] };
    await activity("hold_placed", entry);
    bookings.push(entry);
    if (change.converts) stage = "converted";
  } else if (change.action === "remove_and_convert" && command.action === "remove_and_convert") {
    const selected = command.function_id;
    for (const link of coverage.links) {
      if (link.current.includes(selected) && ended(link)) await retire(link, [selected]);
    }
    const { rows } = await db.query(
      "select crm_private.change_function_with_choices($1,$2,'delete',$3,null) as revision",
      [id, event.revision, selected],
    );
    if (rows[0]?.revision !== revision) throw new BookingError("stale");
    stage = "converted";
  } else if (change.action === "release_hold" && command.action === "release_hold") {
    await retire(change.link, change.link.current, true);
  } else if (change.action === "reopen" && command.action === "reopen") {
    // External cancellation or a changed reservation. This review never
    // claims to release Booking inventory and retains every valid sibling.
    for (const link of coverage.links) {
      await retire(
        link,
        link.current.filter((fid) => !link.covered.includes(fid)),
      );
    }
    if (!retired.length) throw new BookingError("stale");
  } else throw new BookingError("invalid");

  const reopen =
    command.action === "reopen" ? command : command.action === "release_hold" ? command.reopen : undefined;
  if (reopen) {
    if (event.stage !== "converted") throw new BookingError("stale");
    stage = await previousStage(db, id, coverage.previous);
    await db.query("select crm_private.require_active($1)", [reopen.owner]);
    const {
      rows: [work],
    } = await db.query("select crm_private.add_follow_up($1,$2,$3,$4) as id", [
      id,
      reopen.item.recipient_contact_id,
      reopen.item,
      actor,
    ]);
    await activity("follow_up_added", {
      follow_up_id: work.id,
      assignee_staff_id: reopen.item.assignee_staff_id,
    });
  }
  await db.query(
    `update public.crm_events set stage=$2,revision=$3,updated_by=$4,updated_at=clock_timestamp(),
      owner_staff_id=coalesce($5,owner_staff_id) where id=$1`,
    [id, stage, revision, actor, reopen?.owner ?? null],
  );
  if (stage !== event.stage) {
    await activity("stage_changed", {
      stage,
      owner_staff_id: reopen?.owner ?? null,
      reason: reopen ? "Reopened for Booking review" : "All functions covered",
      previous_stage: event.stage,
      ...(command.action === "remove_and_convert" ? { removed_function_id: command.function_id } : {}),
      bookings,
      retired_booking_ids: retired,
    });
  }
  await db.query(
    `insert into crm_private.booking_receipts(event_id,actor_id,request_id,fingerprint,revision)
     values ($1,$2,$3,$4,$5)`,
    [id, actor, command.request_id, hash(command), revision],
  );
  return { revision, replayed: false };
}
