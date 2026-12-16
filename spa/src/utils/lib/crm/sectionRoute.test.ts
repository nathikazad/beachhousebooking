import type { NextApiRequest, NextApiResponse } from "next";
import { expect, it, vi } from "vitest";
import { editSection } from "./section.server";
import edit from "../../../pages/api/crm/event-edit";

vi.mock("./section.server", () => ({ editSection: vi.fn() }));
async function post(method: string, authorization?: string) {
  const req = { method, headers: { authorization }, body: {} } as NextApiRequest;
  const res = { status: vi.fn().mockReturnThis(), setHeader: vi.fn(), json: vi.fn(), end: vi.fn() };
  await edit(req, res as unknown as NextApiResponse);
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}
it("accepts only authenticated POST commands", async () => {
  vi.clearAllMocks();
  expect((await post("GET")).status).toHaveBeenCalledWith(405);
  expect((await post("POST")).status).toHaveBeenCalledWith(401);
  expect(editSection).not.toHaveBeenCalled();
});
it.each([
  ["42501", 403, "denied"],
  ["CR003", 409, "stale"],
  ["22023", 400, "invalid"],
  ["unknown", 500, "unexpected"],
] as const)("maps %s to safe output", async (code, status, kind) => {
  vi.mocked(editSection).mockRejectedValueOnce({ code, path: "private", message: "private" });
  const res = await post("POST", "Bearer test");
  expect(res.status).toHaveBeenCalledWith(status);
  expect(res.json).toHaveBeenCalledWith({ kind });
});
