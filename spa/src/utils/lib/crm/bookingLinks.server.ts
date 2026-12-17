import { readAvailability } from "./availability.server";
import type { QueryExecutor } from "../helper";
import { isOpenStage } from "./contracts";
import { asStaff } from "./events.server";
import {
  mismatch,
  parseBookingCommand,
  type BookingCommand,
  type BookingList,
  type Preview,
  type Link,
  type Reservation,
} from "./bookingLinks";
import {
  BookingError,
  checkReview,
  hash,
  readCoverage,
  replay,
  sign,
  type EventState,
} from "./bookingCoverage.server";

export { BookingError };
type Decision = Extract<BookingCommand, { request_id: string }>;

async function save(
  db: QueryExecutor,
  command: Decision,
  event: EventState,
  stage: string,
  links: Link[],
  booking?: Reservation,
) {
  const { actor } = event;
  const revision = event.revision + 1;
  const id = command.event_id;
  const owner = command.action === "reopen" ? command.owner : null;
  const activity = async (kind: string, fields: object) =>
    db.query(
      `
    insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
    values ($1,$2,$3,$4)`,
      [id, actor, kind, { ...fields, revision }],
    );
  const retired: string[] = [];
  if (command.action === "release" || command.action === "reopen") {
    for (const link of links) {
      if (command.action === "release" && link.id !== command.booking_id) continue;
      const affected = link.current.filter((fid) => !link.covered.includes(fid));
      if (!affected.length) continue;
      await db.query(
        `update crm_private.booking_coverage set retired_at=clock_timestamp()
        where event_id=$1 and booking_id=$2 and function_id=any($3::uuid[]) and retired_at is null`,
        [id, link.id, affected],
      );
      retired.push(link.id);
      await activity("booking_released", {
        booking_id: link.id,
        function_ids: affected,
        status: link.booking?.status ?? null,
      });
    }
    if (!retired.length) throw new BookingError("stale");
  }
  if (command.action === "link" && booking) {
    // The global key arbitrates concurrent links to different events. Only
    // the original event may reverify an explicitly retired reference.
    const saved = await db.query(
      `insert into crm_private.booking_references as ref
      (booking_id,event_id,verified_status,verified_by,details_hash,previous_stage,revision)
      values ($1,$2,$3,$4,$5,$6,$7)
      on conflict(booking_id) do update set verified_status=excluded.verified_status,
        verified_by=excluded.verified_by,verified_at=excluded.verified_at,details_hash=excluded.details_hash,
        previous_stage=excluded.previous_stage,revision=excluded.revision
      where ref.event_id=excluded.event_id returning booking_id`,
      [booking.id, id, booking.status, actor, hash(booking), event.stage, revision],
    );
    if (!saved.rows.length) throw new BookingError("duplicate");
    await db.query(
      `insert into crm_private.booking_coverage(event_id,booking_id,function_id,function_name)
      select event_id,$2,id,name from public.crm_functions where event_id=$1 and id=any($3::uuid[])
      on conflict(booking_id,function_id) do update set retired_at=null,function_name=excluded.function_name`,
      [id, booking.id, command.functions],
    );
    await activity("booking_linked", {
      booking_id: booking.id,
      status: booking.status,
      function_ids: command.functions,
    });
  } else if (command.action === "reopen") {
    await db.query("select crm_private.require_active($1)", [owner]);
    const {
      rows: [work],
    } = await db.query("select crm_private.add_follow_up($1,$2,$3,$4) as id", [
      id,
      command.item.recipient_contact_id,
      command.item,
      actor,
    ]);
    await activity("follow_up_added", {
      follow_up_id: work.id,
      assignee_staff_id: command.item.assignee_staff_id,
    });
  }
  await db.query(
    `update public.crm_events set stage=$2,revision=$3,updated_by=$4,updated_at=clock_timestamp(),
    owner_staff_id=coalesce($5,owner_staff_id) where id=$1`,
    [id, stage, revision, actor, owner],
  );
  if (stage !== event.stage) {
    const bookings = links
      .filter((l) => l.covered.length)
      .map((l) => ({
        booking_id: l.id,
        status: l.booking?.status,
        function_ids: l.covered,
      }));
    if (command.action === "link" && booking) {
      const current = bookings.find((row) => row.booking_id === booking.id);
      if (current) current.function_ids = [...current.function_ids, ...command.functions];
      else bookings.push({ booking_id: booking.id, status: booking.status, function_ids: command.functions });
    }
    await activity("stage_changed", {
      stage,
      owner_staff_id: owner,
      reason: owner ? "Reopened for Booking review" : "All functions covered",
      previous_stage: event.stage,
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

export async function bookingLinks(
  token: string,
  input: unknown,
): Promise<BookingList | Preview | { revision: number; replayed: boolean }> {
  const command = parseBookingCommand(input);
  return asStaff(token, async (db) => {
    const { event_id: id } = command;
    const writing = "request_id" in command;
    const {
      rows: [event],
    } = await db.query(
      `select stage,revision,public.crm_current_staff_id() as actor
      from public.crm_events where id=$1 ${writing ? "for no key update" : "for share"}`,
      [id],
    );
    if (!event) throw new BookingError("stale");
    if (writing) {
      const result = await replay(db, command, event.actor);
      if (result) return result;
    }
    if (event.revision !== command.revision) throw new BookingError("stale");
    const proposed =
      command.action === "preview" || command.action === "link" ? command.booking_id : undefined;
    const { links, covered, review, live, contacts, functions, previous } = await readCoverage(
      db,
      id,
      event,
      writing,
      proposed,
    );
    if (command.action === "list") {
      const availability = await readAvailability(db, id, functions, links);
      return { links, covered, review, availability };
    }
    if ("review" in command) checkReview(command.review, review);
    const complete = functions.length > 0 && functions.every((f) => covered.includes(f.id));
    if (command.action === "reopen") {
      if (!previous || event.stage !== "converted" || complete) throw new BookingError("stale");
      const {
        rows: [last],
      } = await db.query(
        `
        select details->>'previous_stage' as stage from public.crm_event_history
        where event_id=$1 and kind='stage_changed' and details->>'stage'='converted'
        order by occurred_at desc,id desc limit 1`,
        [id],
      );
      const stage = last?.stage ?? previous;
      if (!isOpenStage(stage)) throw new BookingError("stale");
      return save(db, command, event, stage, links);
    }
    if (!isOpenStage(event.stage)) throw new BookingError("stale");
    if (command.action === "release") return save(db, command, event, event.stage, links);
    if (command.action === "convert") {
      if (!complete) throw new BookingError("stale");
      return save(db, command, event, "converted", links);
    }
    const selected = functions.filter((f) => command.functions.includes(f.id));
    if (selected.length !== command.functions.length) throw new BookingError("invalid");
    const booking = live.get(command.booking_id);
    if (!booking) throw new BookingError("missing");
    const proof = sign(["preview", review, selected, booking]);
    if (command.action === "link") checkReview(command.proof, proof);
    if (selected.some((f) => covered.includes(f.id))) throw new BookingError("duplicate");
    if (links.some((link) => link.current.some((fid) => command.functions.includes(fid))))
      throw new BookingError("release_first");
    const existing = links.find((link) => link.id === booking.id);
    if (existing && !existing.retired && selected.some((f) => !existing.functions.includes(f.id)))
      throw new BookingError("duplicate");
    const duplicate = await db.query(
      "select 1 from crm_private.booking_references where booking_id=$1 and event_id<>$2",
      [booking.id, id],
    );
    if (duplicate.rows.length) throw new BookingError("duplicate");
    const problem = mismatch(booking, contacts, selected);
    if (problem) throw new BookingError(problem);
    const converts = functions.every((f) => covered.includes(f.id) || command.functions.includes(f.id));
    if (command.action === "preview") return { booking, proof, converts };
    return save(db, command, event, converts ? "converted" : event.stage, links, booking);
  });
}
