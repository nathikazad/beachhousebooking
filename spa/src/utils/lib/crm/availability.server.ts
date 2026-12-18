import moment from "moment-timezone";
import { convertPropertiesForDb } from "../bookingType";
import type { QueryExecutor } from "../helper";
import {
  bookingProperty,
  type Availability,
  type Link,
  type RequestedFunction,
  type Reservation,
  type VenueAvailability,
} from "./bookingLinks";
import { periods, reservationPeriods } from "./reservationPeriods.server";
import { staffLabel } from "./workspace";

type Slot = {
  functionId: string;
  venue: string;
  property: string;
  startsAt: string;
  endsAt: string;
  status: "preconfirmed";
};
type Period = { id: string; property: string; status: string; start: Date; end: Date };
type Candidate = {
  id: string;
  other: boolean;
  check_in: Date | null;
  check_out: Date | null;
  conflicts: Period[];
};
type Snapshot = Pick<Reservation, "id" | "periods" | "status"> & {
  saved_status: string | null;
  holder: string | null;
};

export function requestedTime(item: RequestedFunction) {
  if (item.linkedPeriod) {
    const { start, end } = item.linkedPeriod;
    return Date.parse(start) < Date.parse(end) ? { start, end } : undefined;
  }
  if (!item.day || !item.start || !item.end) return;
  if (![item.start, item.end].every((time) => /^(?:[01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(time))) return;
  const at = (time: string) => moment.tz(item.day + "T" + time, moment.ISO_8601, true, "Asia/Kolkata");
  const start = at(item.start);
  const end = at(item.end);
  // Only a single date is saved. An earlier or equal end does not tell
  // us which day the rep intended. Never manufacture an overnight slot.
  if (start.isBefore(end)) return { start: start.toISOString(), end: end.toISOString() };
}

function requestedSlots(items: RequestedFunction[], result: Availability) {
  const slots: Slot[] = [];
  for (const item of items) {
    const time = requestedTime(item);
    if (!time) continue;
    result[item.id] = {};
    for (const venue of item.venues) {
      const mapped = bookingProperty(venue);
      if (mapped) {
        const [property] = convertPropertiesForDb([mapped]);
        slots.push({
          functionId: item.id,
          venue,
          property,
          startsAt: time.start,
          endsAt: time.end,
          status: "preconfirmed",
        });
      } else {
        result[item.id][venue] = { kind: "unsupported" };
      }
    }
  }
  return slots;
}

// Booking's conflict function is server-only. Select no customer information.
// Include calendar candidates even if their occupancy backfill is incomplete.
// The calendar columns are UTC timestamps without a time zone.
async function candidates(db: QueryExecutor, eventId: string, slots: Slot[]) {
  const { rows } = await db.query(
    `with conflicts as (
       select distinct conflict_booking_id, property, conflict_status, existing_starts_at, existing_ends_at
       from public.find_booking_conflicts($1::jsonb)
     )
     select b.id::text, b.check_in at time zone 'UTC' as check_in, b.check_out at time zone 'UTC' as check_out,
       exists(select 1 from crm_private.booking_coverage cv
              where cv.booking_id=b.id and cv.event_id<>$2 and cv.retired_at is null) as other,
       c.property, c.conflict_status as status, c.existing_starts_at as start, c.existing_ends_at as "end"
     from public.bookings b left join conflicts c on c.conflict_booking_id=b.id
     where c.conflict_booking_id is not null or (b.status in ('confirmed','preconfirmed') and (
       b.check_in is null or b.check_out is null or b.check_out<=b.check_in or
       not exists(select 1 from public.booking_occupancies o where o.booking_id=b.id and o.status=b.status) or
       exists(select 1 from jsonb_to_recordset($1::jsonb) as s("startsAt" timestamptz, "endsAt" timestamptz)
              where b.check_in<s."endsAt" at time zone 'UTC' and b.check_out>s."startsAt" at time zone 'UTC')
     ))`,
    [JSON.stringify(slots), eventId],
  );
  const byId = new Map<string, Candidate>();
  for (const { id, other, check_in, check_out, ...conflict } of rows) {
    if (!byId.has(id)) byId.set(id, { id, other, check_in, check_out, conflicts: [] });
    if (conflict.property) byId.get(id)!.conflicts.push({ id, ...conflict });
  }
  return Array.from(byId.values());
}

// A later edit (or the original creation of an Inquiry) need not be the
// action that placed the current hold. Use the start of this Preconfirmed run.
async function snapshots(db: QueryExecutor, ids: string[]): Promise<Snapshot[]> {
  await db.query("set local role authenticated");
  const { rows } = await db.query(
    `select b.id::text, b.status, lower(current_data->>'status') as saved_status,
       ${reservationPeriods} as periods,
       case when b.status='preconfirmed' then (
         select case when lower(v->>'status')='preconfirmed'
           and (n=1 or lower(b.json[n-1]->>'status') in ('inquiry','quotation','confirmed','cancelled'))
           then v#>>'{updatedBy,name}' end
         from unnest(b.json) with ordinality as versions(v,n)
         where n=1 or lower(b.json[n-1]->>'status') is distinct from 'preconfirmed'
         order by n desc limit 1
       ) end as holder
     from public.bookings b cross join lateral (select b.json[array_upper(b.json,1)] as current_data) snapshot
     where b.id=any($1::bigint[])`,
    [ids],
  );
  await db.query("reset role");
  return rows;
}

function overlaps(slot: Slot, start: Date, end: Date) {
  return start.getTime() < Date.parse(slot.endsAt) && end.getTime() > Date.parse(slot.startsAt);
}

// Check current snapshots against the actual blocking intervals. Disagreement
// can mean a concurrent change, stale coverage, or an incomplete backfill.
function evidence(candidate: Candidate, snapshot: Snapshot) {
  const { id, check_in, check_out, conflicts } = candidate;
  const { status, saved_status, holder } = snapshot;
  const latest = periods(snapshot.periods);
  const expected: Period[] = [];
  if (status && saved_status === status && (status === "confirmed" || status === "preconfirmed")) {
    for (const item of latest) {
      const start = new Date(item.start);
      const end = new Date(item.end);
      for (const property of convertPropertiesForDb(item.properties)) {
        expected.push({ id, property, status, start, end });
      }
    }
  }
  return { id, other: candidate.other, holder, check_in, check_out, conflicts, expected };
}

function classify(slot: Slot, rows: ReturnType<typeof evidence>[], links: Link[]): VenueAvailability {
  const review = { kind: "review" } as const;
  const current = links.filter((link) => link.current.includes(slot.functionId));
  const matches = (p: Period) => p.property === slot.property && overlaps(slot, p.start, p.end);
  const hits = [];
  for (const row of rows) {
    const { check_in, check_out, conflicts, expected } = row;
    if (
      !expected.length &&
      (!check_in || !check_out || check_in >= check_out || overlaps(slot, check_in, check_out))
    )
      return review;
    const actual = conflicts.filter(matches);
    const periods = expected.filter(matches);
    if (actual.length !== periods.length || actual.length > 1) return review;
    if (actual.length) {
      const [a] = actual;
      const [p] = periods;
      if (a.status !== p.status || +a.start !== +p.start || +a.end !== +p.end) return review;
      hits.push({ ...a, holder: row.holder, other: row.other });
    }
  }
  if (!hits.length) return current.length ? review : { kind: "available" };
  if (hits.length !== 1) return review;
  const [hit] = hits;
  const [own] = current;
  if (
    own &&
    (current.length > 1 ||
      own.id !== hit.id ||
      !own.covered.includes(slot.functionId) ||
      own.booking?.inventory === "uncertain" ||
      own.booking?.status !== hit.status ||
      hit.start.getTime() > Date.parse(slot.startsAt) ||
      hit.end.getTime() < Date.parse(slot.endsAt) ||
      hit.other)
  )
    return review;
  if (hit.status === "confirmed") return { kind: "booked", bookingId: hit.id };
  const holder = hit.holder?.trim();
  return {
    kind: own ? "held_here" : hit.other ? "held_elsewhere" : "held",
    bookingId: hit.id,
    holder: holder && holder.toLowerCase() !== "anonymous" ? staffLabel(holder) : null,
    start: hit.start.toISOString(),
    end: hit.end.toISOString(),
  };
}

export async function readAvailability(
  db: QueryExecutor,
  eventId: string,
  functions: RequestedFunction[],
  links: Link[],
): Promise<Availability | null> {
  const result: Availability = {};
  const slots = requestedSlots(functions, result);
  if (!slots.length) return result;
  // A failed availability query must not invalidate the existing, separately
  // verified coverage list or leave the transaction under a different role.
  await db.query("savepoint crm_availability");
  try {
    const found = await candidates(db, eventId, slots);
    const visible = found.length
      ? await snapshots(
          db,
          found.map((b) => b.id),
        )
      : [];
    const byId = new Map(visible.map((row) => [row.id, row]));
    if (found.some((row) => !byId.has(row.id))) return null;
    const rows = found.map((row) => evidence(row, byId.get(row.id)!));
    for (const slot of slots) result[slot.functionId][slot.venue] = classify(slot, rows, links);
    return result;
  } catch (error) {
    await db.query("rollback to savepoint crm_availability");
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    // Never log customer data, SQL, query parameters or the error message.
    console.error("CRM Booking availability check failed", {
      code: typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : "unknown",
    });
    return null;
  } finally {
    await db.query("release savepoint crm_availability");
  }
}
