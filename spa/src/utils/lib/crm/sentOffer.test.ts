import { expect, it, vi } from "vitest";
import { readCurrentOffer } from "./quotes.server";
import { offerSnapshot } from "./quotes";
import { readSentOffer } from "./sentOffer.server";

vi.mock("./quotes.server", () => ({ readCurrentOffer: vi.fn() }));
const db = { query: vi.fn() };

it("preserves the selected terms but omits private revision notes", async () => {
  const version = {
    amount_paise: 32500001,
    id: crypto.randomUUID(),
    gst: "included" as const,
    inclusions: "Two rooms",
    deposit_paise: 2500000,
    revision_note: "Private",
  };
  const snapshot = offerSnapshot(version);
  vi.mocked(readCurrentOffer).mockResolvedValueOnce({ ...version, title: null });
  const result = await readSentOffer(db, "event", "version");
  expect(readCurrentOffer).toHaveBeenCalledWith(db, "event", "version");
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
  const zero = { amount_paise: 0, gst: null, inclusions: null, deposit_paise: null, id: "zero", title: null };
  vi.mocked(readCurrentOffer).mockResolvedValueOnce(null).mockResolvedValueOnce(zero);
  expect(await readSentOffer(db, "event", "version")).toBeNull();
  expect(await readSentOffer(db, "event", "version")).toEqual({
    amount: "₹0",
    terms: [],
    text: "",
    snapshot: offerSnapshot(zero),
  });
});
