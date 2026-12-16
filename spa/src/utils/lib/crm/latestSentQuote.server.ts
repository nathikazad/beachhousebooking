import type { QueryExecutor } from "../helper";
import type { Gst } from "./quotes";

export type SentQuote = {
  id: string;
  details: {
    revision: number;
    quote_id: string;
    amount_paise: number;
    snapshot: { amount_paise: number; gst: Gst | null };
  };
};

// Read the recorded offer under the event lock. The working estimate can change after sending.
export async function latestSentQuote(
  db: QueryExecutor,
  eventId: string,
): Promise<SentQuote | undefined> {
  const { rows } = await db.query(
    `select id, details from public.crm_event_history
     where event_id=$1 and kind='quote_sent'
     order by (details->>'revision')::int desc limit 1`,
    [eventId],
  );
  return rows[0];
}

export function isConsistentSentQuote(
  { id, details }: SentQuote,
  maxRevision: number,
) {
  return (
    details.quote_id === id &&
    Number.isInteger(details.revision) &&
    details.revision <= maxRevision &&
    Number.isSafeInteger(details.amount_paise) &&
    details.amount_paise >= 0 &&
    details.snapshot?.amount_paise === details.amount_paise
  );
}
