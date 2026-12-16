import { matchesQuotes, reconcileQuotes } from "./quoteHistory";
import { expect, it } from "vitest";
import { currentOption, gstLabel, offerSnapshot, plainOption, putOption, quotesSchema } from "./quotes";

const glass = {
  ...plainOption(35000000, "Glass House"),
  gst: "extra_18" as const,
  extras: [{ name: "Room", price_paise: 105 }],
  deposit_paise: 0,
  revision_note: "Discuss privately",
};
const lawn = plainOption(0, "Lawn");
const original = putOption(putOption(undefined, glass), lawn);

it("keeps a deliberate choice through alternative edits and applies the selected revision", () => {
  const changes = putOption(original, { ...lawn, amount_paise: 200 });
  expect(currentOption(changes)).toBe(glass);
  const chosen = { ...changes, current_option_id: lawn.option_id };
  const revised = putOption(chosen, { ...lawn, amount_paise: 100 });
  expect(currentOption(revised).amount_paise).toBe(100);
  expect(currentOption(chosen).amount_paise).toBe(200);
  expect(original.options[1].amount_paise).toBe(0);
  expect(revised.options[0]).toBe(glass);
});

it("rejects malformed or ambiguous offers before they can change the projection", () => {
  const valid = (value: unknown) => quotesSchema.isValidSync(value, { strict: true });
  expect(valid(original)).toBe(true);
  expect(valid(undefined)).toBe(true);
  for (const malformed of [{}, { options: "x" }, { options: [null] }]) {
    expect(valid(malformed)).toBe(false);
  }
  expect(valid({ ...original, current_option_id: crypto.randomUUID() })).toBe(false);
  expect(valid({ ...original, options: [glass, glass] })).toBe(false);
  for (const fields of [
    { name: " " },
    { amount_paise: "0" },
    { amount_paise: -1 },
    { amount_paise: 0.3 },
    { deposit_paise: Number.MAX_SAFE_INTEGER + 1 },
    { gst: "unknown" },
    { actor: "me" },
    { extras: [{ name: "Valet", price_paise: -1 }] },
    { extras: [{ name: "DJ", price_paise: 2, notes: "x" }] },
  ])
    expect(valid({ ...original, options: [{ ...glass, ...fields }] })).toBe(false);
});

it("copies only customer terms and distinguishes unknown, zero and GST extra", () => {
  expect(offerSnapshot(null)).toBeNull();
  expect(offerSnapshot(0)).toMatchObject({ amount_paise: 0, version_id: null, gst: null });
  const version = {
    ...glass,
    id: crypto.randomUUID(),
    notes: "private",
    extras: [{ ...glass.extras[0], notes: "private" }],
  };
  const snapshot = offerSnapshot(1, version)!;
  version.extras[0].price_paise = 10;
  expect(snapshot).toEqual({
    version_id: version.id,
    option_id: glass.option_id,
    name: glass.name,
    amount_paise: 35000000,
    gst: "extra_18",
    inclusions: null,
    extras: [{ name: "Room", price_paise: 105 }],
    deposit_paise: 0,
    deposit_terms: null,
  });
  expect(gstLabel(snapshot.gst)).toBe("18% GST extra");
  expect(Object.isFrozen(snapshot.extras[0])).toBe(true);
});

it("treats an equal-price retry as unresolved if any package, selection or terms differ", () => {
  expect(matchesQuotes(original, structuredClone(original))).toBe(true);
  expect(matchesQuotes(undefined, undefined)).toBe(true);
  expect(matchesQuotes(undefined, original)).toBe(false);
  expect(matchesQuotes(original, { ...original, current_option_id: lawn.option_id })).toBe(false);
  expect(matchesQuotes(original, putOption(original, { ...lawn, gst: "none" }))).toBe(false);
  expect(
    matchesQuotes(original, putOption(original, { ...glass, extras: [{ name: "Room", price_paise: null }] })),
  ).toBe(false);
  expect(matchesQuotes(original, putOption(original, { ...glass, revision_note: null }))).toBe(false);
});

it("reconciles an independently edited package without reverting another rep's selection", () => {
  const local = putOption(original, { ...glass, deposit_terms: "Refund next day" });
  const saved = putOption({ ...original, current_option_id: lawn.option_id }, { ...lawn, gst: "included" });
  const merged = reconcileQuotes(original, local, saved)!;
  expect(currentOption(merged)).toEqual(currentOption(saved));
  expect(merged.options[0].deposit_terms).toBe("Refund next day");
});
