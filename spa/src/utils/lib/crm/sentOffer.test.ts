import { expect, it, vi } from "vitest";
import { readCurrentOffer } from "./quotes.server";
import { offerSnapshot, plainQuote } from "./quotes";
import { readSentOffer } from "./sentOffer.server";

vi.mock("./quotes.server", () => ({ readCurrentOffer: vi.fn() }));
const db = { query: vi.fn() };

it("preserves the selected terms but omits private revision notes and optional charges from the total", async () => {
  const snapshot = offerSnapshot({
    ...plainQuote(32500001),
    id: crypto.randomUUID(),
    gst: "included",
    extras: [
      { name: "Valet", price_paise: 0 },
      { name: "DJ", price_paise: null },
    ],
    inclusions: "Two rooms",
    deposit_paise: 2500000,
    deposit_terms: "After check-out",
    other_terms: "Valid today",
    revision_note: "Private",
  });
  vi.mocked(readCurrentOffer).mockResolvedValueOnce(snapshot);
  const result = await readSentOffer(db, "event");
  expect(readCurrentOffer).toHaveBeenCalledWith(db, "event");
  expect(result).toEqual({
    snapshot,
    amount: "₹3,25,000.01",
    text: "Tax · GST included\nIncludes · Two rooms\nOptional extra · Valet · ₹0\nOptional extra · DJ · Price unknown\nRefundable deposit · ₹25,000\nDeposit terms · After check-out\nOther terms · Valid today",
    terms: [
      { label: "Tax", value: "GST included" },
      { label: "Includes", value: "Two rooms" },
      { label: "Optional extra", value: "Valet · ₹0" },
      { label: "Optional extra", value: "DJ · Price unknown" },
      { label: "Refundable deposit", value: "₹25,000" },
      { label: "Deposit terms", value: "After check-out" },
      { label: "Other terms", value: "Valid today" },
    ],
  });
  expect(JSON.stringify(result)).not.toContain("Private");
});
it("never infers tax and distinguishes missing from zero", async () => {
  vi.mocked(readCurrentOffer).mockResolvedValueOnce(null).mockResolvedValueOnce(offerSnapshot({ ...plainQuote(0), id: "zero" }));
  expect(await readSentOffer(db, "event")).toBeNull();
  expect(await readSentOffer(db, "event")).toEqual({
    amount: "₹0",
    terms: [],
    text: "",
    snapshot: offerSnapshot({ ...plainQuote(0), id: "zero" }),
  });
});
