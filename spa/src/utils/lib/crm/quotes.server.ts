import type { QueryExecutor } from "../helper";
import { offerSnapshot, type OfferSnapshot } from "./quotes";

// Call under asStaff. For recording an external send, first lock the parent
// event and check its revision in the same transaction as the snapshot write.
export async function readCurrentOffer(db: QueryExecutor, eventId: string): Promise<OfferSnapshot | null> {
  const { rows } = await db.query(
    `select to_jsonb(q) as version
     from public.crm_events e join public.crm_quote_versions q
       on q.event_id=e.id and q.id=e.current_quote_version_id
     where e.id=$1 and crm_private.require_active(public.crm_current_staff_id()) is not null`,
    [eventId],
  );
  return rows[0] ? offerSnapshot(rows[0].version) : null;
}
