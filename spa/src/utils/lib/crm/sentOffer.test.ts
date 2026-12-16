import type { NextApiRequest, NextApiResponse } from "next";
import { expect, it, vi } from "vitest";
import quoteSent from "../../../pages/api/crm/quote-sent";
import { recordSentQuote } from "./quoteSent.server";
import { readCurrentOffer } from "./quotes.server";
import { offerSnapshot, plainOption } from "./quotes";
import { readSentOffer } from "./sentOffer.server";

vi.mock("./quotes.server", () => ({ readCurrentOffer: vi.fn() }));
vi.mock("./quoteSent.server", () => ({ recordSentQuote: vi.fn() }));
const db = { query: vi.fn() };

it("preserves the selected terms but omits private revision notes and optional charges from the total", async () => {
  const snapshot = offerSnapshot(1, {
    ...plainOption(32500001, "Reception"),
    id: crypto.randomUUID(),
    gst: "included",
    extras: [
      { name: "Valet", price_paise: 0 },
      { name: "DJ", price_paise: null },
    ],
    inclusions: "Two rooms",
    deposit_paise: 2500000,
    deposit_terms: "After check-out",
    revision_note: "Private",
  });
  vi.mocked(readCurrentOffer).mockResolvedValueOnce(snapshot);
  const result = await readSentOffer(db, "event");
  expect(readCurrentOffer).toHaveBeenCalledWith(db, "event");
  expect(result).toEqual({
    snapshot,
    amount: "₹3,25,000.01",
    terms: [
      { label: "Option", value: "Reception" },
      { label: "Tax", value: "GST included" },
      { label: "Includes", value: "Two rooms" },
      { label: "Optional extra", value: "Valet · ₹0" },
      { label: "Optional extra", value: "DJ · Price unknown" },
      { label: "Refundable deposit", value: "₹25,000" },
      { label: "Deposit terms", value: "After check-out" },
    ],
  });
  expect(JSON.stringify(result)).not.toContain("Private");
});
it("never infers tax or an option for a plain estimate and distinguishes missing from zero", async () => {
  vi.mocked(readCurrentOffer).mockResolvedValueOnce(null).mockResolvedValueOnce(offerSnapshot(0));
  expect(await readSentOffer(db, "event")).toBeNull();
  expect(await readSentOffer(db, "event")).toEqual({ amount: "₹0", terms: [], snapshot: offerSnapshot(0) });
});
const body = { mode: "preview", eventId: crypto.randomUUID(), revision: 7 };
async function call(authorization?: string, method = "POST") {
  const req = { method, headers: { authorization }, body };
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  await quoteSent(req as NextApiRequest, res as unknown as NextApiResponse);
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}
it("requires an authenticated POST for preview and save", async () => {
  vi.clearAllMocks();
  expect((await call(undefined, "GET")).status).toHaveBeenCalledWith(405);
  expect((await call("Basic test")).status).toHaveBeenCalledWith(401);
  expect(recordSentQuote).not.toHaveBeenCalled();
  vi.mocked(recordSentQuote).mockResolvedValueOnce({ kind: "missing" });
  expect((await call("Bearer fixture")).json).toHaveBeenCalledWith({ kind: "missing" });
  expect(recordSentQuote).toHaveBeenCalledWith("fixture", body);
});
it.each([
  ["42501", 403, "denied"],
  ["CR003", 409, "stale"],
  ["CR002", 409, "changed_retry"],
  ["invalid_input", 400, "invalid"],
  ["auth_unavailable", 503, "retry"],
  ["unknown", 500, "unexpected"],
] as const)("does not leak raw %s errors", async (code, status, kind) => {
  vi.mocked(recordSentQuote).mockRejectedValueOnce({ code, detail: "sensitive" });
  const res = await call("Bearer fixture");
  expect(res.status).toHaveBeenCalledWith(status);
  expect(res.json).toHaveBeenCalledWith({ kind });
});
