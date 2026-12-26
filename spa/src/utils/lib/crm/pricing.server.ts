import type { QueryExecutor } from "../helper";
import type { CreateEvent, SaveResult, parsePricingEdit } from "./contracts";

// Intake fills only an empty budget within the parent inquiry transaction.
export async function applyInquiryPricing(db: QueryExecutor, event: CreateEvent, saved: SaveResult) {
  if (saved.replayed) return;
  await db.query("select crm_private.save_event_pricing($1,null,$2)", [
    saved.event_id,
    JSON.stringify({ budget_paise: event.budget_paise }),
  ]);
}

export async function editBudget(db: QueryExecutor, edit: ReturnType<typeof parsePricingEdit>) {
  const { eventId, revision, budget_paise } = edit;
  const { rows } = await db.query("select crm_private.save_event_pricing($1,$2,$3) as revision", [
    eventId,
    revision,
    JSON.stringify({ budget_paise }),
  ]);
  return rows[0].revision as number;
}
