import { loadCoverage, type EventState } from "./bookingCoverage.server";
import { staffTransactions } from "./events.server";
import { projectBookings } from "./reservationProjection.server";

// Read and lock linked inquiries in bounded, ordered batches. Never use a
// client-provided status, function list or identity to compute coverage.
export async function reconcileBookings(token: string, eventId?: string) {
  const transact = await staffTransactions(token);
  const size = 100;
  let after: string | null = null;
  do {
    after = await transact(async (db): Promise<string | null> => {
      await db.query("set local lock_timeout='4s'");
      const { rows }: { rows: (EventState & { id: string })[] } = await db.query(
        `select id,stage,revision,booking_stage,fully_confirmed,booking_review,held_count,confirmed_count,
          public.crm_current_staff_id() as actor
        from public.crm_events e where ($1::uuid is null or e.id=$1)
          and ($2::uuid is null or e.id>$2)
          and (booking_stage is not null or booking_review or exists
          (select from crm_private.booking_coverage c where c.event_id=e.id and c.retired_at is null))
        order by id limit $3 for no key update`,
        [eventId ?? null, after, size],
      );
      if (!rows.length) return null;
      const forEvent = await loadCoverage(
        db,
        rows.map((event) => event.id),
        true,
      );
      for (const event of rows) await projectBookings(db, event.id, event, forEvent(event.id, event));
      return rows.length === size ? rows[rows.length - 1].id : null;
    });
  } while (after);
}
