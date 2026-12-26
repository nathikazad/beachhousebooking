import type { QueryExecutor } from "../helper";
import { formatRupees } from "./pricing";
import { gstLabel, offerSnapshot } from "./quotes";
import { readCurrentOffer } from "./quotes.server";

// Use the same terms for confirmation and Progress. A refundable deposit is
// independent of the quoted amount.
export async function readSentOffer(db: QueryExecutor, eventId: string, versionId: string) {
  const offer = await readCurrentOffer(db, eventId, versionId);
  if (!offer) return null;
  const snapshot = offerSnapshot(offer);
  const terms: { label: string; value: string }[] = [];
  if (snapshot.title) terms.push({ label: "Title", value: snapshot.title });
  if (snapshot.gst) terms.push({ label: "Tax", value: gstLabel(snapshot.gst) });
  if (snapshot.inclusions) terms.push({ label: "Includes", value: snapshot.inclusions });
  if (snapshot.deposit_paise !== null) {
    terms.push({ label: "Refundable deposit", value: formatRupees(snapshot.deposit_paise) });
  }
  const text = terms.map(({ label, value }) => label + " · " + value).join("\n");
  return { snapshot, amount: formatRupees(snapshot.amount_paise), terms, text };
}
