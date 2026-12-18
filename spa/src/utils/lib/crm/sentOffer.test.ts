import { expect, it, vi } from "vitest";
import { readCurrentOffer } from "./quotes.server";
import { offerSnapshot, plainQuote } from "./quotes";
import { readSentOffer } from "./sentOffer.server";

vi.mock("./quotes.server", () => ({ readCurrentOffer: vi.fn() }));
const db = { query: vi.fn() };

it("preserves the selected terms but omits private revision notes", async () => {
  const snapshot = offerSnapshot({
    ...plainQuote(32500001),
    id: crypto.randomUUID(),
    gst: "included",
    inclusions: "Two rooms",
    deposit_paise: 2500000,
    revision_note: "Private",
  });
  vi.mocked(readCurrentOffer).mockResolvedValueOnce(snapshot);
  const result = await readSentOffer(db, "event");
  expect(readCurrentOffer).toHaveBeenCalledWith(db, "event");
  expect(result).toEqual({
    snapshot,
    amount: "₹3,25,000.01",
    text: "Tax · GST included\nIncludes · Two rooms\nRefundable deposit · ₹25,000",
    terms: [
      { label: "Tax", value: "GST included" },
      { label: "Includes", value: "Two rooms" },
      { label: "Refundable deposit", value: "₹25,000" },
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
