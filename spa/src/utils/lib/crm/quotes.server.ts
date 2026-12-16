import type { QueryExecutor } from "../helper";
import { offerSnapshot, type OfferSnapshot, type QuoteBook } from "./quotes";

// Call under asStaff. For recording an external send, first lock the parent
// event and check its revision in the same transaction as the snapshot write.
export async function readCurrentOffer(db: QueryExecutor, eventId: string): Promise<OfferSnapshot | null> {
  const { rows } = await db.query(
    `select e.estimate_paise, to_jsonb(q) as version
     from public.crm_events e left join public.crm_quote_versions q
       on q.event_id=e.id and q.id=e.current_quote_version_id
     where e.id=$1 and crm_private.require_active(public.crm_current_staff_id()) is not null`,
    [eventId],
  );
  if (!rows[0]) return null;
  // pg returns standalone bigint columns as strings. JSONB uses numbers.
  const { estimate_paise, version } = rows[0];
  return offerSnapshot(estimate_paise === null ? null : Number(estimate_paise), version ?? undefined);
}

// Invoke BEFORE filling unknown estimate fields. A matched event can already
// have an independent estimate that must remain current.
export async function applyInquiryQuotes(
  db: QueryExecutor,
  quotes: QuoteBook | undefined,
  saved: { event_id: string; replayed: boolean },
) {
  if (saved.replayed || !quotes) return;
  await db.query("select crm_private.add_inquiry_quotes($1,$2)", [saved.event_id, JSON.stringify(quotes)]);
}

export async function editQuotePricing(
  db: QueryExecutor,
  edit: {
    eventId: string;
    revision: number;
    budget_paise: number | null;
    estimate_paise: number | null;
    next_promise: string | null;
    quotes: QuoteBook;
    estimate_option_id?: string;
  },
): Promise<number> {
  const { rows } = await db.query("select crm_private.edit_quote_pricing($1,$2,$3) as revision", [
    edit.eventId,
    edit.revision,
    JSON.stringify(edit),
  ]);
  return rows[0].revision;
}
