import type { QueryExecutor } from "../helper";
import { formatRupees } from "./pricing";
import { gstLabel } from "./quotes";
import { readCurrentOffer } from "./quotes.server";

// Use the same terms for confirmation and Progress. Optional extras and
// refundable deposits are independent of the quoted amount.
export async function readSentOffer(db: QueryExecutor, eventId: string) {
  const snapshot = await readCurrentOffer(db, eventId);
  if (!snapshot) return null;
  const terms: { label: string; value: string }[] = [];
  if (snapshot.gst) terms.push({ label: "Tax", value: gstLabel(snapshot.gst) });
  if (snapshot.inclusions) terms.push({ label: "Includes", value: snapshot.inclusions });
  for (const extra of snapshot.extras) {
    const price = extra.price_paise === null ? "Price unknown" : formatRupees(extra.price_paise);
    terms.push({ label: "Optional extra", value: extra.name + " · " + price });
  }
  if (snapshot.deposit_paise !== null) {
    terms.push({ label: "Refundable deposit", value: formatRupees(snapshot.deposit_paise) });
  }
  if (snapshot.deposit_terms) terms.push({ label: "Deposit terms", value: snapshot.deposit_terms });
  if (snapshot.other_terms) terms.push({ label: "Other terms", value: snapshot.other_terms });
  const text = terms.map(({ label, value }) => label + " · " + value).join("\n");
  return { snapshot, amount: formatRupees(snapshot.amount_paise), terms, text };
}
