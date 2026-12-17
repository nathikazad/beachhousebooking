import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { periods, reservationPeriods } from "./reservationPeriods.server";
import type { QueryExecutor } from "../helper";
import { convertPropertiesForDb, convertStringOnlyToProperty } from "../bookingType";
import { mismatch, type BookingProblem, type Link, type Reservation } from "./bookingLinks";
import type { ScheduledFunction } from "./holdReview.server";
import type { Decision, ReservationCommand, Uncommitted } from "./holds";

export class BookingError extends Error {
  constructor(readonly kind: BookingProblem) {
    super(kind);
  }
}
export const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function sign(values: unknown[]) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("Missing server signing key");
  const key = createHmac("sha256", secret).update("crm.booking.review.v1").digest();
  return createHmac("sha256", key).update(JSON.stringify(values)).digest("hex");
}
export function checkReview(actual: string, expected: string) {
  if (!timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) throw new BookingError("changed");
}

type Occupancy = { id: string; property: string; status: string; start: Date; end: Date };

// The conflict check sees only intersections with requested dates. Compare
// the entire inventory too, including any unexpected date outside that window.
export function inventoryState(booking: Reservation, rows: Occupancy[]): Reservation["inventory"] {
  if (["cancelled", "inquiry", "quotation"].includes(booking.status ?? ""))
    return rows.length === 0 ? "ended" : "uncertain";
  if (booking.status !== "preconfirmed" && booking.status !== "confirmed") return "uncertain";
  const remaining = [...rows];
  if (!booking.periods.length) return "uncertain";
  for (const period of booking.periods) {
    if (!period.properties.length) return "uncertain";
    for (const venue of convertPropertiesForDb(period.properties.map(convertStringOnlyToProperty))) {
      const index = remaining.findIndex(
        (row) =>
          row.status === booking.status &&
          row.property === venue &&
          +row.start === Date.parse(period.start) &&
          +row.end === Date.parse(period.end),
      );
      if (index === -1) return "uncertain";
      remaining.splice(index, 1);
    }
  }
  return remaining.length ? "uncertain" : "verified";
}

// Authenticated has SELECT only. Take a server-side row lock without reading
// customer data, then project the reservation under Booking's actual policy.
// Errors roll back the entire transaction, including the local role switch.
export async function reservations(db: QueryExecutor, ids: string[], lock: boolean) {
  if (!ids.length) return new Map<string, Reservation>();
  const existing = await db.query(
    `select b.id::text from public.bookings b where b.id=any($1::bigint[]) order by b.id ${lock ? "for update" : ""}`,
    [ids],
  );
  await db.query("set local role authenticated");
  const { rows } = await db.query(
    `
    select b.id::text, coalesce(array_length(b.json,1),0) as revision,
      b.status, b.client_name as name, b.client_phone_number as phone,
      (lower(current_data->>'status')=b.status::text
        and current_data#>>'{client,name}'=b.client_name
        and current_data#>>'{client,phone}'=b.client_phone_number) as consistent,
      ${reservationPeriods} as periods
    from public.bookings b cross join lateral (select b.json[array_upper(b.json,1)] as current_data) snapshot
    where b.id=any($1::bigint[])`,
    [ids],
  );
  await db.query("reset role");
  if (existing.rows.some(({ id }) => !rows.some((row) => row.id === id))) throw new BookingError("denied");
  const { rows: inventory } = await db.query(
    `select booking_id::text as id,property,status,starts_at as start,ends_at as "end"
       from public.booking_occupancies where booking_id=any($1::bigint[])`,
    [ids],
  );
  return new Map<string, Reservation>(
    rows.map(({ consistent, ...row }) => {
      const booking = { ...row, name: row.name ?? "", phone: row.phone ?? "", periods: periods(row.periods) };
      const state = consistent
        ? inventoryState(
            booking,
            inventory.filter((slot) => slot.id === row.id),
          )
        : "uncertain";
      return [row.id, { ...booking, inventory: state }];
    }),
  );
}

type Reference = Pick<Link, "id" | "functions" | "current" | "names" | "verified_status"> & {
  previous_stage: string;
};
export type EventState = { actor: string; revision: number; stage: string };

export async function readCoverage(db: QueryExecutor, id: string, event: EventState, lock: boolean) {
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
  const live = await reservations(db, ids, lock);
  const functions: ScheduledFunction[] = (
    await db.query(
      `
    select f.id,f.name,f.guest_count as guests,f.event_date::text as day,f.start_time::text as start,f.end_time::text as end,
      coalesce(c.venues,'{}') as venues from public.crm_functions f
    left join public.crm_function_choices c on c.function_id=f.id
    where f.event_id=$1 order by f.position`,
      [id],
    )
  ).rows;
  const { rows: contacts }: { rows: { name: string; phone: string; is_primary: boolean }[] } = await db.query(
    `
    select c.is_primary,p.full_name as name,p.phone_e164 as phone
    from public.crm_event_contacts c join public.crm_people p on p.id=c.person_id
    where c.event_id=$1 order by p.id for share of p`,
    [id],
  );
  // Older links have the same eligibility rules as new holds. Re-evaluate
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
  const review = sign(["list", id, event, functions, contacts, links]);
  return { links, covered, review, contacts, functions, previous: refs.at(-1)?.previous_stage };
}

export type Coverage = Awaited<ReturnType<typeof readCoverage>>;

export async function replay(db: QueryExecutor, command: Decision, actor: string, checking: boolean) {
  const {
    rows: [receipt],
  } = await db.query(
    `select fingerprint, revision from crm_private.booking_receipts
    where event_id=$1 and actor_id=$2 and request_id=$3`,
    [command.event_id, actor, command.request_id],
  );
  if (!receipt) return;
  const fingerprint = hash(command);
  // Repeated checks must still revalidate the original review. A delayed
  // write with this key, even with the original payload, is no longer valid.
  if (checking && receipt.fingerprint === "closed:" + fingerprint) return;
  if (receipt.fingerprint !== fingerprint) throw new BookingError("stale");
  return { revision: receipt.revision, replayed: true };
}

// Authentication or a pool wait can leave an earlier request outside the
// event lock. Before reporting a definite absence, close that staff member's
// request ID under the same lock. This never changes the event or Booking.
export async function closeAttempt(
  db: QueryExecutor,
  event: EventState,
  command: Decision | Extract<ReservationCommand, { action: "removal_result" }>,
): Promise<{ result: Uncommitted }> {
  const removal = command.action === "removal_result";
  await db.query(
    `insert into crm_private.booking_receipts(event_id,actor_id,request_id,fingerprint,revision)
     values ($1,$2,$3,$4,$5) on conflict (event_id,actor_id,request_id) do nothing`,
    [
      command.event_id,
      event.actor,
      removal ? command.reference_id : command.request_id,
      "closed:" + (removal ? "removal" : hash(command)),
      event.revision,
    ],
  );
  return { result: { committed: false } };
}
