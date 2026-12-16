import { createHash, createHmac } from "node:crypto";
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
const details = ({ id, name, phone, periods }: Reservation) => hash([id, name, phone, periods]);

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
      case when current_data->>'bookingType'='Event' then
        (select coalesce(jsonb_agg(jsonb_build_object(
          'name', item->>'eventName','properties',item->'properties',
          'start',item->>'startDateTime','end',item->>'endDateTime') order by position),'[]')
         from jsonb_array_elements(current_data->'events') with ordinality as e(item,position)
         where item->>'markForDeletion' is distinct from 'true')
      else jsonb_build_array(jsonb_build_object('properties',b.properties,
        'start',b.check_in at time zone 'UTC','end',b.check_out at time zone 'UTC')) end as periods
    from public.bookings b cross join lateral (select b.json[array_upper(b.json,1)] as current_data) snapshot
    where b.id=any($1::bigint[])`,
    [ids],
  );
  await db.query("reset role");
  if (locked && locked.rows.length !== rows.length) throw new BookingError("denied");
  return new Map<string, Reservation>(rows.map((row) => [row.id, row]));
}

type Reference = {
  id: string;
  functions: string[];
  current_ids: string[];
  verified: string;
  details_hash: string;
  previous_stage: string;
};
function liveLink(ref: Reference, booking?: Reservation): Link {
  const valid =
    booking &&
    (booking.status === "preconfirmed" || booking.status === "confirmed") &&
    details(booking) === ref.details_hash;
  return {
    id: ref.id,
    verified: ref.verified,
    functions: ref.functions,
    retired: !ref.current_ids.length,
    booking: booking ?? null,
    covered: valid ? ref.current_ids : [],
  };
}

type Decision = Extract<BookingCommand, { action: "link" | "reopen" }>;
type EventState = { actor: string; revision: number; stage: string };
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

async function save(db: QueryExecutor, command: Decision, event: EventState, stage: string, links: Link[]) {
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
  const invalid = links.filter((l) => !l.covered.length && !l.retired).map((l) => l.id);
  await db.query(
    `update crm_private.booking_coverage set retired_at=clock_timestamp()
    where event_id=$1 and booking_id=any($2::bigint[]) and retired_at is null`,
    [id, invalid],
  );
  if (command.action === "link") {
    const booking = links.at(-1)!.booking!;
    await db.query(
      `insert into crm_private.booking_references
      (booking_id,event_id,verified_status,verified_by,details_hash,previous_stage,revision)
      values ($1,$2,$3,$4,$5,$6,$7)`,
      [booking.id, id, booking.status, actor, details(booking), event.stage, revision],
    );
    await db.query(
      `insert into crm_private.booking_coverage(event_id,booking_id,function_id)
      select $1,$2,unnest($3::uuid[])`,
      [id, booking.id, command.functions],
    );
    await activity("booking_linked", {
      booking_id: booking.id,
      status: booking.status,
      function_ids: command.functions,
    });
  } else {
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
  if (stage !== event.stage)
    await activity("stage_changed", {
      stage,
      owner_staff_id: owner,
      reason: owner ? "Reopened for Booking review" : "All functions covered",
      bookings: links
        .filter((l) => l.covered.length)
        .map((l) => ({ booking_id: l.id, status: l.booking?.status, function_ids: l.covered })),
      retired_booking_ids: invalid,
    });
  await db.query(
    `insert into crm_private.booking_receipts(event_id,actor_id,request_id,fingerprint,revision)
    values ($1,$2,$3,$4,$5)`,
    [id, actor, command.request_id, hash(command), revision],
  );
  return { revision, replayed: false };
}

export function bookingLinks(
  token: string,
  input: unknown,
): Promise<BookingList | Preview | { revision: number; replayed: boolean }> {
  const command = parseBookingCommand(input);
  return asStaff(token, async (db) => {
    const { event_id: id } = command;
    const writing = command.action === "link" || command.action === "reopen";
    const {
      rows: [event],
    } = await db.query(
      `select stage,revision,public.crm_current_staff_id() as actor
      from public.crm_events where id=$1 ${writing ? "for update" : "for share"}`,
      [id],
    );
    if (!event) throw new BookingError("stale");
    if (writing) {
      const result = await replay(db, command, event.actor);
      if (result) return result;
    }
    if (event.revision !== command.revision) throw new BookingError("stale");
    const refs: Reference[] = (
      await db.query(
        `
      select r.booking_id::text as id,r.verified_status as verified,r.details_hash,r.previous_stage,
        array_agg(c.function_id order by c.function_id) as functions,
        coalesce(array_agg(c.function_id order by c.function_id) filter(where c.retired_at is null),'{}') as current_ids
      from crm_private.booking_references r join crm_private.booking_coverage c using(event_id,booking_id)
      where r.event_id=$1 group by r.booking_id order by r.revision`,
        [id],
      )
    ).rows;
    const ids = refs.map((r) => r.id);
    if ("booking_id" in command) {
      if (!isOpenStage(event.stage)) throw new BookingError("stale");
      if (ids.includes(command.booking_id)) throw new BookingError("duplicate");
      ids.push(command.booking_id);
    }
    const live = await reservations(db, ids, writing);
    const links = refs.map((r) => liveLink(r, live.get(r.id)));
    const covered = links.flatMap((link) => link.covered);
    if (command.action === "list") return { links, covered };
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
    if (command.action === "reopen") {
      const last = refs.at(-1);
      if (!last || event.stage !== "converted" || functions.every((f) => covered.includes(f.id)))
        throw new BookingError("stale");
      return save(db, command, event, last.previous_stage, links);
    }
    const selected = functions.filter((f) => command.functions.includes(f.id));
    if (selected.length !== command.functions.length) throw new BookingError("invalid");
    if (selected.some((f) => covered.includes(f.id))) throw new BookingError("duplicate");
    const booking = live.get(command.booking_id);
    if (!booking) throw new BookingError("missing");
    const duplicate = await db.query("select 1 from crm_private.booking_references where booking_id=$1", [
      booking.id,
    ]);
    if (duplicate.rows.length) throw new BookingError("duplicate");
    const proof = createHmac("sha256", token)
      .update(JSON.stringify([id, event.revision, selected, booking, links]))
      .digest("hex");
    if (command.action === "link" && command.proof !== proof) throw new BookingError("changed");
    const contacts = await db.query(
      `select p.full_name as name,p.phone_e164 as phone
      from public.crm_event_contacts c join public.crm_people p on p.id=c.person_id
      where c.event_id=$1 order by p.id for share of p`,
      [id],
    );
    const problem = mismatch(booking, contacts.rows, selected);
    if (problem) throw new BookingError(problem);
    const converts = functions.every((f) => covered.includes(f.id) || command.functions.includes(f.id));
    if (command.action === "preview") return { booking, proof, converts };
    links.push({
      id: booking.id,
      booking,
      functions: command.functions,
      covered: command.functions,
      retired: false,
      verified: booking.status!,
    });
    return save(db, command, event, converts ? "converted" : event.stage, links);
  });
}
