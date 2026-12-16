import type { NextApiRequest, NextApiResponse } from "next";
import { expect, it, vi } from "vitest";
import reopen from "../../../pages/api/crm/reopen";
import { reopenInquiry } from "./reopen.server";
vi.mock("./reopen.server", () => ({ reopenInquiry: vi.fn() }));

const body = { event_id: crypto.randomUUID(), revision: 7 };
async function call(authorization?: string, method = "POST") {
  const req = { method, headers: { authorization }, body };
  const res = {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    end: vi.fn(),
    json: vi.fn(),
  };
  await reopen(req as NextApiRequest, res as unknown as NextApiResponse);
  expect(res.setHeader).toHaveBeenCalledWith(
    "Cache-Control",
    "private, no-store",
  );
  return res;
}
it("requires an authenticated POST for reopening", async () => {
  vi.clearAllMocks();
  expect((await call(undefined, "GET")).status).toHaveBeenCalledWith(405);
  expect((await call("Basic test")).status).toHaveBeenCalledWith(401);
  expect(reopenInquiry).not.toHaveBeenCalled();
  vi.mocked(reopenInquiry).mockResolvedValueOnce({
    id: "entry",
    replayed: false,
  });
  expect((await call("Bearer fixture")).json).toHaveBeenCalledWith({
    id: "entry",
    replayed: false,
  });
  expect(reopenInquiry).toHaveBeenCalledWith("fixture", body);
});
it.each([
  ["42501", 403, "denied"],
  ["CR003", 409, "stale"],
  ["CR002", 409, "changed_retry"],
  ["CR004", 400, "invalid"],
  ["invalid_input", 400, "invalid"],
  ["auth_unavailable", 503, "retry"],
  ["unknown", 500, "unexpected"],
] as const)("does not leak raw %s errors", async (code, status, kind) => {
  vi.mocked(reopenInquiry).mockRejectedValueOnce({ code, detail: "sensitive" });
  const res = await call("Bearer fixture");
  expect(res.status).toHaveBeenCalledWith(status);
  expect(res.json).toHaveBeenCalledWith({ kind });
});
