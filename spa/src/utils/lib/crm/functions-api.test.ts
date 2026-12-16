import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, expect, it, vi } from "vitest";
import handler from "../../../pages/api/crm/functions";
import { changeFunction } from "./functions.server";

vi.mock("./functions.server", () => ({ changeFunction: vi.fn() }));
beforeEach(() => vi.resetAllMocks());

const body = {
  action: "delete",
  eventId: crypto.randomUUID(),
  functionId: crypto.randomUUID(),
  revision: 2,
};
async function request(method: string, authorization?: string) {
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  await handler(
    { method, headers: { authorization }, body } as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}

it("requires POST and a bearer token before dispatch", async () => {
  const get = await request("GET");
  expect(get.status).toHaveBeenCalledWith(405);
  expect(get.setHeader).toHaveBeenCalledWith("Allow", "POST");
  const missing = await request("POST");
  expect(missing.status).toHaveBeenCalledWith(401);
  expect(changeFunction).not.toHaveBeenCalled();
});

it("returns the committed revision to the caller", async () => {
  vi.mocked(changeFunction).mockResolvedValue(3);
  const res = await request("POST", "Bearer fixture");
  expect(changeFunction).toHaveBeenCalledWith("fixture", body);
  expect(res.json).toHaveBeenCalledWith({ revision: 3 });
});

it.each([
  ["42501", 403, "denied"],
  ["invalid_input", 400, "invalid"],
  ["23514", 400, "invalid"],
  ["22023", 400, "invalid"],
  ["CR003", 409, "stale"],
  ["auth_unavailable", 503, "retry"],
  ["unknown", 500, "unexpected"],
])("maps %s without returning raw database data", async (code, status, kind) => {
  vi.mocked(changeFunction).mockRejectedValue({
    code,
    detail: "Private guest information",
    path: "sensitive",
  });
  const res = await request("POST", "Bearer fixture");
  expect(res.status).toHaveBeenCalledWith(status);
  expect(res.json).toHaveBeenCalledWith({ kind });
});
