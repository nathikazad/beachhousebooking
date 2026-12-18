import type { CrmRows } from "./database.types";
import type { Quote } from "./quotes";

// Extras and the two retired terms stay in the table until older app versions
// are gone; nothing reads them.
type RetiredColumns = "extras" | "deposit_terms" | "other_terms";
export type QuoteVersion = Omit<CrmRows["crm_quote_versions"], RetiredColumns> &
  Pick<Quote, "gst"> & { actor: { display_name: string } | null };

// History order never determines the current terms. A migrated event can
// point to an earlier revision, or await review with no selected price.
export function currentQuote(
  versions: QuoteVersion[],
  id: string | null,
  price: number | null,
): Quote | undefined {
  if (id === null && price === null) return;
  const version = versions.find((item) => item.id === id);
  if (!version || version.amount_paise !== price) throw Error("Incomplete quote. Reload the event.");
  const { amount_paise, gst, inclusions, deposit_paise, revision_note } = version;
  return { amount_paise, gst, inclusions, deposit_paise, revision_note };
}

// A lost response can be recovered only when every field matches.
export function sameTerms(current?: Quote, item?: Quote) {
  if (!current || !item) return current === item;
  return (
    current.amount_paise === item.amount_paise &&
    current.gst === item.gst &&
    current.inclusions === item.inclusions &&
    current.deposit_paise === item.deposit_paise &&
    current.revision_note === item.revision_note
  );
}
