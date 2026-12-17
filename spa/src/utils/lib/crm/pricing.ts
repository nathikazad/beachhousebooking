import type { Quote } from "./quotes";
import type { QuoteVersion } from "./quoteHistory";
import { CrmInputError } from "./contracts";
import type { CrmRows } from "./database.types";

export type Pricing = Pick<CrmRows["crm_events"], "budget_paise" | "next_promise" | "notes"> & {
  quote?: Quote;
  previous_quotes?: QuoteVersion[];
  quote_needs_review?: boolean;
};
export type PricingDraft = {
  quote?: Quote;
  budget: string;
  next_promise: string;
  notes: string;
};

// Accept plain decimals and pasted Indian currency. Validate grouping before
// removing commas so a misplaced decimal separator cannot multiply a price.
export function parseRupees(
  input: string,
  path: "budget_paise" | "amount_paise" | "deposit_paise" | "price_paise",
) {
  const value = input.trim();
  if (!value) return null;
  const match = /^₹?\s*(\d+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d{0,2}))?$/.exec(value);
  if (!match) throw new CrmInputError(path);
  const paise = Number(match[1].replaceAll(",", "") + (match[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(paise)) throw new CrmInputError(path);
  return paise;
}

// Split the exact digits before formatting. Dividing a large safe paise
// integer by 100 can round away the last paisa.
function rupees(paise: number, grouped: boolean) {
  const digits = String(paise).padStart(3, "0");
  const whole = digits.slice(0, -2);
  const fraction = digits.slice(-2);
  return (
    (grouped ? Number(whole).toLocaleString("en-IN") : whole) + (fraction === "00" ? "" : "." + fraction)
  );
}

export function formatRupees(paise: number) {
  return "₹" + rupees(paise, true);
}

export type QuoteIndicator =
  | { quoteNeedsReview: true; estimatePaise: null }
  | { quoteNeedsReview?: false; estimatePaise: number | null };

// The displayed price never falls back to budget or a historical amount.
export function quoteIndicator(
  event: Pick<CrmRows["crm_events"], "estimate_paise" | "quote_needs_review">,
): QuoteIndicator {
  return event.quote_needs_review
    ? { quoteNeedsReview: true, estimatePaise: null }
    : { quoteNeedsReview: false, estimatePaise: event.estimate_paise };
}

export function quoteLabel(quote: QuoteIndicator, view: "list" | "detail") {
  if (quote.quoteNeedsReview) return "Check quote history";
  if (quote.estimatePaise === null) return "No quote yet";
  return (view === "list" ? "Quote " : "") + formatRupees(quote.estimatePaise);
}

export function pricingDraft(value: Pricing): PricingDraft {
  return {
    quote: value.quote,
    budget: value.budget_paise === null ? "" : rupees(value.budget_paise, false),
    next_promise: value.next_promise ?? "",
    notes: value.notes ?? "",
  };
}

export function pricingAnswers(draft: PricingDraft): Pricing {
  return {
    ...(draft.quote && { quote: draft.quote }),
    budget_paise: parseRupees(draft.budget, "budget_paise"),
    next_promise: draft.next_promise.trim() || null,
    notes: draft.notes.trim() || null,
  };
}

export function budgetError(draft: PricingDraft) {
  try {
    parseRupees(draft.budget, "budget_paise");
  } catch {
    return "Enter ₹0 or more with up to two decimal places, e.g. 1,00,000.50.";
  }
}
