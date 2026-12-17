import type { CrmRows } from "./database.types";
import type { Quote } from "./quotes";

export type QuoteVersion = CrmRows["crm_quote_versions"] &
  Pick<Quote, "gst" | "extras"> & { actor: { display_name: string } | null };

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
  const { amount_paise, gst, inclusions, extras, deposit_paise, deposit_terms, other_terms, revision_note } =
    version;
  return { amount_paise, gst, inclusions, extras, deposit_paise, deposit_terms, other_terms, revision_note };
}

// A lost response can be recovered only when every field matches.
export function sameTerms(current?: Quote, item?: Quote) {
  if (!current || !item) return current === item;
  return (
    current.other_terms === item.other_terms &&
    current.amount_paise === item.amount_paise &&
    current.gst === item.gst &&
    current.inclusions === item.inclusions &&
    current.deposit_paise === item.deposit_paise &&
    current.deposit_terms === item.deposit_terms &&
    current.revision_note === item.revision_note &&
    current.extras.length === item.extras.length &&
    current.extras.every(
      (extra, i) => extra.name === item.extras[i].name && extra.price_paise === item.extras[i].price_paise,
    )
  );
}
