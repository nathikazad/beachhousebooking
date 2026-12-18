import { expect, it } from "vitest";
import { currentQuote, sameTerms, type QuoteVersion } from "./quoteHistory";
import { gstLabel, offerSnapshot, plainQuote, quoteSchema } from "./quotes";

const quote = {
  ...plainQuote(35000000),
  gst: "extra_18" as const,
  deposit_paise: 0,
  revision_note: "Discuss privately",
};

it("accepts an optional whole quote, rejecting partial or package writes", () => {
  const valid = (value: unknown) => quoteSchema.isValidSync(value, { strict: true });
  expect(valid(quote)).toBe(true);
  expect(valid(undefined)).toBe(true);
  for (const malformed of [null, {}, { options: [] }, { amount_paise: 0 }]) expect(valid(malformed)).toBe(false);
  for (const fields of [
    { name: "Wedding" }, { option_id: crypto.randomUUID() }, { amount_paise: "0" },
    { amount_paise: -1 }, { amount_paise: 0.3 }, { deposit_paise: Number.MAX_SAFE_INTEGER + 1 },
    { gst: "unknown" }, { actor: "me" }, { extras: [] }, { deposit_terms: null }, { other_terms: null },
  ]) expect(valid({ ...quote, ...fields })).toBe(false);
});

it("selects only the pointed-to revision even if the amount matches a newer one", () => {
  const versions = [{ ...quote, id: "new", gst: "none" }, { ...quote, id: "old" }] as QuoteVersion[];
  expect(currentQuote(versions, "old", quote.amount_paise)).toEqual(quote);
  expect(currentQuote(versions, null, null)).toBeUndefined();
  expect(() => currentQuote(versions, "unknown", quote.amount_paise)).toThrow("Incomplete");
  expect(() => currentQuote(versions, "old", 0)).toThrow("Incomplete");
});

it("copies only customer terms, including zero and GST extra", () => {
  const version = { ...quote, id: crypto.randomUUID(), notes: "private" };
  const snapshot = offerSnapshot(version);
  expect(snapshot).toEqual({
    version_id: version.id, amount_paise: 35000000, gst: "extra_18", inclusions: null, deposit_paise: 0,
  });
  expect(gstLabel(snapshot.gst)).toBe("18% GST extra");
  expect(Object.isFrozen(snapshot)).toBe(true);
});

it("requires every term for equal-price retry recovery", () => {
  expect(sameTerms(quote, structuredClone(quote))).toBe(true);
  expect(sameTerms(undefined, undefined)).toBe(true);
  expect(sameTerms(undefined, quote)).toBe(false);
  for (const patch of [
    { gst: "none" as const }, { revision_note: null }, { deposit_paise: null }, { inclusions: "Lunch" },
  ]) expect(sameTerms(quote, { ...quote, ...patch })).toBe(false);
});
