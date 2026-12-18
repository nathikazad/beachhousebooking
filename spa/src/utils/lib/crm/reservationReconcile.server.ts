import { loadCoverage, type EventState } from "./bookingCoverage.server";
import { classifyCrmError, staffTransactions } from "./events.server";
import { ended } from "./bookingLinks";
import { bookingSummary, projectBookings } from "./reservationProjection.server";

// Read linked inquiries in bounded, ordered batches. Never use a
// client-provided status, function list or identity to compute coverage.
export async function reconcileBookings(token: string, eventId?: string) {
  const transact = await staffTransactions(token);
  return reconcileScope(transact, eventId);
}

async function reconcileScope(transact: Awaited<ReturnType<typeof staffTransactions>>, eventId?: string): Promise<void> {
  const size = 100;
  let after: string | null = null;
  let transientFailure: unknown;
  do {
    const changed: string[] = [];
    after = await transact(async (db): Promise<string | null> => {
      await db.query("set local lock_timeout='4s'");
      const { rows }: { rows: (EventState & { id: string })[] } = await db.query(
        `select id,stage,revision,booking_stage,fully_confirmed,booking_review,held_count,confirmed_count,
          public.crm_current_staff_id() as actor
        from public.crm_events e where ($1::uuid is null or e.id=$1)
          and ($2::uuid is null or e.id>$2)
          and (booking_stage is not null or booking_review or exists
          (select from crm_private.booking_coverage c where c.event_id=e.id and c.retired_at is null))
        order by id limit $3 ${eventId ? "for no key update" : ""}`,
        [eventId ?? null, after, size],
      );
      if (!rows.length) return null;
      const forEvent = await loadCoverage(
        db,
        rows.map((event) => event.id),
        !!eventId,
        true,
      );
      for (const event of rows) {
        const coverage = forEvent(event.id, event);
        if (eventId) {
          await projectBookings(db, event.id, event, coverage);
          continue;
        }
        // List scans are read-only. Re-read only changed events under their
        // own locks, so viewing Events never locks the full Booking archive.
        const summary = bookingSummary(coverage.links, coverage.functions.length);
        if (summary && !event.booking_review && summary.stage === event.booking_stage &&
            summary.full === event.fully_confirmed && summary.held === event.held_count &&
            summary.confirmed === event.confirmed_count &&
            coverage.links.every(link => !ended(link) && link.last_status === link.booking?.status)) continue;
        changed.push(event.id);
      }
      return rows.length === size ? rows[rows.length - 1].id : null;
    });
    for (const id of changed) {
      try {
        await reconcileScope(transact, id);
      } catch (error) {
        if (classifyCrmError(error).kind !== "retry") throw error;
        transientFailure = error;
      }
    }
  } while (after);
  if (transientFailure) throw transientFailure;
}
