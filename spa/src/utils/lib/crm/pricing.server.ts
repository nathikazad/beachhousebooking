import type { QueryExecutor } from "../helper";
import type { CreateEvent, SaveResult, parsePricingEdit } from "./contracts";

// Keep the parent inquiry's revision and receipt. Only explicit edits can
// replace an existing quote, including after a timed-out submission.
export async function applyInquiryPricing(db: QueryExecutor, event: CreateEvent, saved: SaveResult) {
  if (saved.replayed) return;
  const { budget_paise, next_promise, quote } = event;
  await db.query("select crm_private.save_event_pricing($1,null,$2)", [
    saved.event_id,
    JSON.stringify({ budget_paise, next_promise, quote }),
  ]);
}

export async function editQuotePricing(db: QueryExecutor, edit: ReturnType<typeof parsePricingEdit>) {
  const { eventId, revision, ...answers } = edit;
  const { rows } = await db.query("select crm_private.save_event_pricing($1,$2,$3) as revision", [
    eventId,
    revision,
    JSON.stringify(answers),
  ]);
  return rows[0].revision as number;
}
