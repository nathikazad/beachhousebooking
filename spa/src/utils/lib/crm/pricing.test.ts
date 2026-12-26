import { expect, it } from "vitest";
import {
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
    const draft = { budget: input };
    expect(budgetError(draft)).toEqual(expect.any(String));
    expect(() => pricingAnswers(draft)).toThrowError(expect.objectContaining({ path: "budget_paise" }));
    expect(() => parseRupees(input, "amount_paise")).toThrowError(
      expect.objectContaining({ path: "amount_paise" }),
    );
  },
);

it("round trips budget, including the upper end of the safe range", () => {
  for (const paise of [null, 0, 5, 50, 100, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER]) {
    const value = { budget_paise: paise };
    expect(pricingAnswers(pricingDraft(value))).toEqual(value);
    if (paise !== null) expect(parseRupees(formatRupees(paise), "amount_paise")).toBe(paise);
  }
});
