import { plainQuote } from "./quotes";
import { expect, it } from "vitest";
import {
  quoteIndicator,
  quoteLabel,
  formatRupees,
  parseRupees,
  pricingAnswers,
  pricingDraft,
  budgetError,
} from "./pricing";

it.each([
  ["", null],
  ["   ", null],
  ["0", 0],
  ["0.00", 0],
  ["₹0.01", 1],
  ["1.15", 115],
  ["10.", 1000],
  ["₹ 12,34,567.8", 123456780],
  ["₹3,00,000", 30000000],
  ["90071992547409.91", Number.MAX_SAFE_INTEGER],
] as const)("reads %s without rounding", (input, expected) => {
  expect(parseRupees(input, "budget_paise")).toBe(expected);
  expect(parseRupees(input, "amount_paise")).toBe(expected);
});

it.each(["-1", "-0", "1e5", "+10", "₹", "1,00", "1,,000", "1.234", "0x12", "1 2", "90071992547409.92"])(
  "rejects %s and identifies each invalid amount",
  (input) => {
    const draft = { budget: input, notes: "", next_promise: "" };
    expect(budgetError(draft)).toEqual(expect.any(String));
    expect(() => pricingAnswers(draft)).toThrowError(expect.objectContaining({ path: "budget_paise" }));
    for (const path of ["amount_paise", "deposit_paise", "price_paise"] as const)
      expect(() => parseRupees(input, path)).toThrowError(expect.objectContaining({ path }));
  },
);

it("round trips all four answers, including the upper end of the safe range", () => {
  for (const paise of [null, 0, 5, 50, 100, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER]) {
    const value = {
      budget_paise: paise,
      ...(paise !== null && { quote: plainQuote(paise) }),
      next_promise: "Send terms",
      notes: "First\nSecond",
    };
    expect(pricingAnswers(pricingDraft(value))).toEqual(value);
    if (paise !== null) expect(parseRupees(formatRupees(paise), "amount_paise")).toBe(paise);
  }
});

it("keeps budgets, unanswered quotes and unresolved history distinct on both screens", () => {
  const event = { budget_paise: 30000000, estimate_paise: null, quote_needs_review: false };
  const empty = quoteIndicator(event);
  const unresolved = quoteIndicator({ ...event, quote_needs_review: true });
  for (const view of ["list", "detail"] as const) {
    expect(quoteLabel(empty, view)).toBe("No quote yet");
    expect(quoteLabel(unresolved, view)).toBe("Check quote history");
  }
  const zero = quoteIndicator({ ...event, estimate_paise: 0 });
  expect(quoteLabel(zero, "list")).toBe("Quote ₹0");
  expect(quoteLabel(zero, "detail")).toBe("₹0");
  expect(quoteLabel({ estimatePaise: 123456789 }, "list")).toBe("Quote ₹12,34,567.89");
  expect(quoteLabel({ estimatePaise: 32500000 }, "detail")).toBe("₹3,25,000");
});
