import { expect, it, vi } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import handler from "../../../pages/api/crm/outcomes";
import { CrmInputError } from "./contracts";
import { asStaff } from "./events.server";
import { parseLoss, LOSS_REASONS } from "./outcomes";

vi.mock("./events.server", async (original) => ({
  ...(await original<typeof import("./events.server")>()),
  asStaff: vi.fn(),
}));

const input = {
  event_id: crypto.randomUUID(),
  request_id: crypto.randomUUID(),
  revision: 1,
  quote_id: null,
  decision: "declined",
  reason: "Other",
  note: "  Plans changed  ",
};

it.each(LOSS_REASONS)("allows %s, requiring detail only for Other", (reason) => {
  const note = reason === "Other" ? input.note : "   ";
  expect(parseLoss({ ...input, reason, note }).note).toBe(reason === "Other" ? "Plans changed" : null);
});

it("records no response independently without a reason or note", () => {
  expect(parseLoss({ ...input, decision: "no_response", reason: null, note: undefined })).toMatchObject({
    decision: "no_response",
    reason: null,
    note: null,
  });
});

it.each([
  { reason: null },
  { reason: "Price" },
  { reason: ["Other"] },
  { decision: "no_response" },
  { decision: "negotiating" },
  { note: " \n " },
  { note: null },
  { note: 12 },
  { note: "a\u0000b" },
  { note: "x".repeat(2001) },
  { request_id: null },
  { event_id: "bad" },
  { quote_id: undefined },
  { revision: "1" },
  { amount_paise: 1 },
  { actor_staff_id: input.event_id },
  { stage: "lost" },
])("rejects an invalid decision or spoofed field %#", (fields) => {
  expect(() => parseLoss({ ...input, ...fields })).toThrow(CrmInputError);
});
async function call(method: string, authorization?: string, extra = {}) {
  const req = {
    method,
    headers: { authorization },
    body: { ...input, ...extra },
  };
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  await handler(req as NextApiRequest, res as unknown as NextApiResponse);
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}
it("accepts only authenticated POST and never forwards a spoofed actor or raw failure", async () => {
  expect((await call("GET")).status).toHaveBeenCalledWith(405);
  expect((await call("POST")).status).toHaveBeenCalledWith(401);
  expect(
    (await call("POST", "Bearer fixture", { actor_staff_id: input.event_id })).status,
  ).toHaveBeenCalledWith(400);
  expect(asStaff).not.toHaveBeenCalled();
  vi.mocked(asStaff).mockRejectedValueOnce({ code: "CR002", detail: "private" });
  const res = await call("POST", "Bearer fixture");
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith({ kind: "changed_retry" });
});
