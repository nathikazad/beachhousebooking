import { currentOption, type QuoteBook } from "./quotes";
import type { SavedPackage } from "./quoteHistory";
import { CrmInputError } from "./contracts";
import type { CrmRows } from "./database.types";

export type Pricing = Pick<
  CrmRows["crm_events"],
  "budget_paise" | "estimate_paise" | "next_promise" | "notes"
> & { quotes?: QuoteBook; packages?: SavedPackage[] };
export type PricingDraft = {
  // Local provenance only. A new alternative must never inherit an unrelated price.
  estimateOptionId?: string;
  quotes?: QuoteBook;
  budget: string;
  estimate: string;
  next_promise: string;
  notes: string;
};

// Accept plain decimals and pasted Indian currency. Validate grouping before
// removing commas so a misplaced decimal separator cannot multiply a price.
export function parseRupees(input: string, path: "budget_paise" | "estimate_paise") {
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

// The working amount is independent of budget and of any historic sent terms.
export function effectiveEstimate(event: Pick<Pricing, "estimate_paise">) {
  return event.estimate_paise;
}

export function estimateLabel(paise: number | null) {
  return paise === null ? "No quote yet" : "Est. " + formatRupees(paise);
}

export function pricingDraft(value: Pricing): PricingDraft {
  const estimate = value.estimate_paise;
  return {
    ...(value.quotes && { quotes: value.quotes }),
    budget: value.budget_paise === null ? "" : rupees(value.budget_paise, false),
    estimate: estimate === null ? "" : rupees(estimate, false),
    next_promise: value.next_promise ?? "",
    notes: value.notes ?? "",
  };
}

export function pricingAnswers(draft: PricingDraft): Pricing {
  return {
    ...(draft.quotes && { quotes: draft.quotes }),
    budget_paise: parseRupees(draft.budget, "budget_paise"),
    estimate_paise: draft.quotes
      ? currentOption(draft.quotes).amount_paise
      : parseRupees(draft.estimate, "estimate_paise"),
    next_promise: draft.next_promise.trim() || null,
    notes: draft.notes.trim() || null,
  };
}

export function pricingErrors(draft: PricingDraft) {
  function check(input: string, path: "budget_paise" | "estimate_paise") {
    try {
      parseRupees(input, path);
    } catch {
      return "Enter ₹0 or more with up to two decimal places, e.g. 1,00,000.50.";
    }
  }
  return { budget: check(draft.budget, "budget_paise"), estimate: check(draft.estimate, "estimate_paise") };
}
