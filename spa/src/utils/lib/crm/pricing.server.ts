import type { QueryExecutor } from "../helper";
import type { CreateEvent, SaveResult } from "./contracts";

// The caller has just created or locked and revised the event inside asStaff.
// Keep its revision, actor and inquiry history. A replay must never restore
// answers that staff have since cleared. Only explicit edits replace answers.
export async function applyInquiryPricing(db: QueryExecutor, event: CreateEvent, saved: SaveResult) {
  if (saved.replayed) return;
  await db.query(
    `update public.crm_events set
       budget_paise=coalesce(budget_paise,$2),
       estimate_paise=coalesce(estimate_paise,$3),
       next_promise=coalesce(next_promise,$4),
       notes=coalesce(notes,$5)
     where id=$1 and (
       (budget_paise is null and $2::bigint is not null) or
       (estimate_paise is null and $3::bigint is not null) or
       (next_promise is null and $4::text is not null) or
       (notes is null and $5::text is not null)
     )`,
    [saved.event_id, event.budget_paise, event.estimate_paise, event.next_promise, event.notes],
  );
}
