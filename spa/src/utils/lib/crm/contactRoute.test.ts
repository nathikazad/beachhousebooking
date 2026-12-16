import type { NextApiRequest, NextApiResponse } from "next";
import { expect, it, vi } from "vitest";
import contacts from "../../../pages/api/crm/contacts";
import { changeContact } from "./contacts.server";

vi.mock("./contacts.server", () => ({ changeContact: vi.fn() }));

async function call(authorization?: string, method = "POST") {
  const req = { method, headers: { authorization }, body: { operation: "unlink" } };
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  await contacts(req as NextApiRequest, res as unknown as NextApiResponse);
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}

it("protects contact changes and match results behind POST and a bearer", async () => {
  vi.clearAllMocks();
  expect((await call(undefined, "GET")).status).toHaveBeenCalledWith(405);
  expect((await call("Basic other")).status).toHaveBeenCalledWith(401);
  expect(changeContact).not.toHaveBeenCalled();
  vi.mocked(changeContact).mockResolvedValueOnce({ revision: 8 });
  expect((await call("Bearer fixture")).json).toHaveBeenCalledWith({ revision: 8 });
  expect(changeContact).toHaveBeenCalledWith("fixture", { operation: "unlink" });
});

it.each([
  ["42501", 403, "denied"],
  ["CR003", 409, "stale"],
  ["invalid_input", 400, "invalid"],
  ["40P01", 503, "retry"],
  ["unknown", 500, "unexpected"],
])("redacts contact failures for %s", async (code, status, kind) => {
  vi.mocked(changeContact).mockRejectedValueOnce({ code, detail: "private" });
  const res = await call("Bearer fixture");
  expect(res.status).toHaveBeenCalledWith(status);
  expect(res.json).toHaveBeenCalledWith({ kind });
});
