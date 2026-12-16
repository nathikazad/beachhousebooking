import type { CrmRows } from "./database.types";
import { plainOption, putOption, type QuoteBook, type QuoteOption } from "./quotes";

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

// A timeout followed by a stale retry is a success only if every saved term
// matches. Equal headline amounts are insufficient, even on the same option.
export function matchesQuotes(saved?: QuoteBook, submitted?: QuoteBook) {
  if (!saved || !submitted) return saved === submitted;
  if (
    saved.current_option_id !== submitted.current_option_id ||
    saved.options.length !== submitted.options.length
  )
    return false;
  return submitted.options.every((item) => {
    const current = saved.options.find((row) => row.option_id === item.option_id);
    return current && sameTerms(current, item);
  });
}

export function sameTerms(current: QuoteOption, item: QuoteOption) {
  return (
    current.name === item.name &&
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

// A temporary estimate gets a local id when the editor first opens. Compare
// against that same id, so a concurrent conversion consumes it exactly once.
// An independently named or edited alternative still survives the conflict.
export function estimateBase(amount: number | null, optionId?: string) {
  if (amount === null || !optionId) return undefined;
  return putOption(undefined, plainOption(amount, "Original estimate", optionId));
}

export type QuoteEdits = { options: Set<string>; selection: boolean };

export function quoteEdits(base?: QuoteBook, local?: QuoteBook, prior?: QuoteEdits): QuoteEdits {
  const options = new Set(prior?.options);
  for (const item of local?.options ?? []) {
    const previous = base?.options.find((row) => row.option_id === item.option_id);
    if (!previous || !sameTerms(previous, item)) options.add(item.option_id);
  }
  return {
    options,
    selection: !!prior?.selection || local?.current_option_id !== base?.current_option_id,
  };
}

// Remember deliberate changes through successive conflicts, even if an
// intermediate revision happens to match the rep's proposal.
export function reconcileQuotes(
  base?: QuoteBook,
  local?: QuoteBook,
  saved?: QuoteBook,
  edits = quoteEdits(base, local),
) {
  if (!local) return saved;
  if (!saved) return local;
  const options = [...saved.options];
  for (const item of local.options) {
    if (!edits.options.has(item.option_id)) continue;
    const index = options.findIndex((row) => row.option_id === item.option_id);
    if (index === -1) options.push(item);
    else options[index] = item;
  }
  return {
    options,
    current_option_id: edits.selection ? local.current_option_id : saved.current_option_id,
  };
}
