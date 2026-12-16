import { applyInquiryQuotes } from "./quotes.server";
import type { QueryExecutor } from "../helper";
import type { CreateEvent, SaveResult } from "./contracts";

// The caller has just created or locked and revised the event inside asStaff.
// Keep its revision, actor and inquiry history. A replay must never restore
// answers that staff have since cleared. Only explicit edits replace answers.
export async function applyInquiryPricing(db: QueryExecutor, event: CreateEvent, saved: SaveResult) {
  if (saved.replayed) return;
  await applyInquiryQuotes(db, event.quotes, saved);
  await db.query("select crm_private.apply_inquiry_pricing($1,$2,$3,$4)", [
    saved.event_id,
    event.budget_paise,
    event.estimate_paise,
    event.next_promise,
  ]);
}
