import type { NextApiRequest, NextApiResponse } from "next";
import { expect, it, vi } from "vitest";
import notes from "../../../pages/api/crm/notes";
import { editNotes } from "./events.server";

vi.mock("./events.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./events.server")>()),
  editNotes: vi.fn(),
}));

async function call(authorization?: string, method = "POST") {
  const req = {
    method,
    headers: { authorization },
    body: { id: "event", revision: 3, notes: "draft", owner_staff_id: "spoof" },
  };
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  await notes(req as NextApiRequest, res as unknown as NextApiResponse);
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}
it("requires POST with a bearer and never accepts actor or owner from a caller", async () => {
  vi.clearAllMocks();
  expect((await call(undefined, "GET")).status).toHaveBeenCalledWith(405);
  expect((await call("Basic other")).status).toHaveBeenCalledWith(401);
  expect(editNotes).not.toHaveBeenCalled();
  vi.mocked(editNotes).mockResolvedValueOnce(4);
  const res = await call("Bearer fixture");
  expect(editNotes).toHaveBeenCalledWith("fixture", "event", 3, "draft");
  expect(res.json).toHaveBeenCalledWith({ revision: 4 });
});
it.each([
  ["42501", 403, "denied"],
  ["CR003", 409, "stale"],
  ["CR002", 409, "changed_retry"],
  ["CR001", 409, "needs_follow_up"],
  ["invalid_input", 400, "invalid"],
  ["auth_unavailable", 503, "retry"],
  ["unknown", 500, "unexpected"],
] as const)("returns only the safe category for %s", async (code, status, kind) => {
  vi.mocked(editNotes).mockRejectedValueOnce({ code, detail: "sensitive" });
  const res = await call("Bearer fixture");
  expect(res.status).toHaveBeenCalledWith(status);
  expect(res.json).toHaveBeenCalledWith({ kind });
});
