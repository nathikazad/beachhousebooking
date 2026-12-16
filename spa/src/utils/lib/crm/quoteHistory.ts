import type { CrmRows } from "./database.types";
import type { QuoteBook, QuoteOption } from "./quotes";

type Version = CrmRows["crm_quote_versions"] &
  Pick<QuoteOption, "gst" | "extras"> & {
    actor: { display_name: string };
  };
export type SavedPackage = { id: string; versions: Version[] };

export function quoteBook(packages: SavedPackage[], selectedId: string | null): QuoteBook | undefined {
  if (!packages.length && !selectedId) return undefined;
  let current_option_id: string | undefined;
  const options = packages.map(({ id, versions }): QuoteOption => {
    const latest = versions.at(-1);
    if (!latest || latest.option_id !== id) throw new Error("Incomplete quote");
    if (latest.id === selectedId) current_option_id = id;
    const {
      option_id,
      name,
      amount_paise,
      gst,
      inclusions,
      extras,
      deposit_paise,
      deposit_terms,
      revision_note,
    } = latest;
    return {
      option_id,
      name,
      amount_paise,
      gst,
      inclusions,
      extras,
      deposit_paise,
      deposit_terms,
      revision_note,
    };
  });
  if (!current_option_id) throw new Error("Missing current quote");
  return { current_option_id, options };
}
