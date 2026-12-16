import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { convertStringOnlyToProperty } from "../bookingType";
import type { QueryExecutor } from "../helper";
import { isOpenStage } from "./contracts";
import { asStaff } from "./events.server";
import {
  mismatch,
  parseBookingCommand,
  type BookingCommand,
  type BookingList,
  type Preview,
  type BookingProblem,
  type Link,
  type RequestedFunction,
  type Reservation,
} from "./bookingLinks";

export class BookingError extends Error {
  constructor(readonly kind: BookingProblem) {
    super(kind);
  }
}
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function sign(values: unknown[]) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("Missing server signing key");
  const key = createHmac("sha256", secret).update("crm.booking.review.v1").digest();
  return createHmac("sha256", key).update(JSON.stringify(values)).digest("hex");
}
function checkReview(actual: string, expected: string) {
  if (!timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) throw new BookingError("changed");
}

// Use the actual occupancy periods, never the union of Stay and Event properties.
// Incomplete or unknown snapshots cannot cover a function.
function periods(items: Reservation["periods"]): Reservation["periods"] {
  try {
    return items.map((item) => {
      if (!Array.isArray(item.properties) || !item.start || !item.end) throw new Error("Incomplete period");
      return { ...item, properties: item.properties.map(convertStringOnlyToProperty) };
    });
  } catch {
    return [];
  }
}

// Authenticated has SELECT only. Take a server-side row lock without reading
// customer data, then project the reservation under Booking's actual policy.
// Errors roll back the entire transaction, including the local role switch.
async function reservations(db: QueryExecutor, ids: string[], lock: boolean) {
  if (!ids.length) return new Map<string, Reservation>();
  const locked = lock
    ? await db.query("select 1 from public.bookings where id=any($1::bigint[]) order by id for share", [ids])
    : null;
  await db.query("set local role authenticated");
  const { rows } = await db.query(
    `
    select b.id::text, b.status, b.client_name as name, b.client_phone_number as phone,
      case when current_data->>'bookingType'='Event' and jsonb_typeof(current_data->'events')='array' then
        (select coalesce(jsonb_agg(jsonb_build_object(
          'name', item->>'eventName','properties',item->'properties',
          'start',item->>'startDateTime','end',item->>'endDateTime') order by position),'[]')
         from jsonb_array_elements(current_data->'events') with ordinality as e(item,position)
         where item->>'markForDeletion' is distinct from 'true')
      when current_data->>'bookingType'='Stay' then
        jsonb_build_array(jsonb_build_object('properties',current_data->'properties',
          'start',current_data->>'startDateTime','end',current_data->>'endDateTime'))
      else '[]'::jsonb end as periods
    from public.bookings b cross join lateral (select b.json[array_upper(b.json,1)] as current_data) snapshot
    where b.id=any($1::bigint[])`,
    [ids],
  );
  await db.query("reset role");
  if (locked && locked.rows.length !== rows.length) throw new BookingError("denied");
  return new Map<string, Reservation>(
    rows.map((row) => [
      row.id,
      { ...row, name: row.name ?? "", phone: row.phone ?? "", periods: periods(row.periods) },
    ]),
  );
}

type Reference = Pick<Link, "id" | "functions" | "current" | "names" | "verified_status"> & {
  previous_stage: string;
};
type Decision = Extract<BookingCommand, { request_id: string }>;
type EventState = { actor: string; revision: number; stage: string };

async function readCoverage(db: QueryExecutor, command: BookingCommand, event: EventState) {
  const id = command.event_id;
  const refs: Reference[] = (
    await db.query(
      `
    select r.booking_id::text as id,r.verified_status,r.previous_stage,
      jsonb_object_agg(c.function_id,c.function_name) as names,
      array_agg(c.function_id order by c.function_id) as functions,
      coalesce(array_agg(c.function_id order by c.function_id) filter(where c.retired_at is null),'{}') as current
    from crm_private.booking_references r join crm_private.booking_coverage c using(event_id,booking_id)
    where r.event_id=$1 group by r.booking_id order by r.revision`,
      [id],
    )
  ).rows;
  const ids = refs.map((r) => r.id);
  if (command.action === "preview" || command.action === "link") {
    if (!ids.includes(command.booking_id)) ids.push(command.booking_id);
  }
  const live = await reservations(db, ids, "request_id" in command);
  const functions: RequestedFunction[] = (
    await db.query(
      `
    select f.id,f.event_date::text as day,f.start_time::text as start,f.end_time::text as end,
      coalesce(c.venues,'{}') as venues from public.crm_functions f
    left join public.crm_function_choices c on c.function_id=f.id
    where f.event_id=$1 order by f.position`,
      [id],
    )
  ).rows;
  const { rows: contacts } = await db.query(
    `
    select p.full_name as name,p.phone_e164 as phone
    from public.crm_event_contacts c join public.crm_people p on p.id=c.person_id
    where c.event_id=$1 order by p.id for share of p`,
    [id],
  );
  // Old and proposed mappings have identical eligibility rules. Re-evaluate
  // each independently so a changed period doesn't invalidate its siblings.
  const links: Link[] = refs.map(({ id, current, functions: history, names, verified_status }) => {
    const booking = live.get(id) ?? null;
    const covered = current.filter((fid) => {
      const item = functions.find((f) => f.id === fid);
      return item && booking && !mismatch(booking, contacts, [item]);
    });
    return {
      id,
      booking,
      names,
      verified_status,
      current,
      functions: history,
      retired: !current.length,
      covered,
    };
  });
  const covered = links.flatMap((link) => link.covered);
  const review = sign(["list", id, event, functions, links]);
  return { links, covered, review, live, contacts, functions, previous: refs.at(-1)?.previous_stage };
}

async function replay(db: QueryExecutor, command: Decision, actor: string) {
  const {
    rows: [receipt],
  } = await db.query(
    `select fingerprint, revision from crm_private.booking_receipts
    where event_id=$1 and actor_id=$2 and request_id=$3`,
    [command.event_id, actor, command.request_id],
  );
  if (!receipt) return;
  if (receipt.fingerprint !== hash(command)) throw new BookingError("stale");
  return { revision: receipt.revision, replayed: true };
}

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
    const { links, covered, review, live, contacts, functions, previous } = await readCoverage(
      db,
      command,
      event,
    );
    if (command.action === "list") return { links, covered, review };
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
