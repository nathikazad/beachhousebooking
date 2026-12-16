import type { NextApiRequest, NextApiResponse } from "next";
import { expect, it, vi } from "vitest";
import pricing from "../../../pages/api/crm/events/pricing";
import { editPricing } from "./events.server";
vi.mock("./events.server", async (load) => ({
  ...(await load<typeof import("./events.server")>()),
  editPricing: vi.fn(),
}));

async function request(method = "POST", authorization = "Bearer test") {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), end: vi.fn(), setHeader: vi.fn() };
  await pricing(
    { method, headers: { authorization }, body: { revision: 1 } } as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}

it("only accepts bearer-authenticated POST and returns the revision", async () => {
  expect((await request("GET")).status).toHaveBeenCalledWith(405);
  expect((await request("POST", "Basic test")).status).toHaveBeenCalledWith(401);
  expect(editPricing).not.toHaveBeenCalled();
  vi.mocked(editPricing).mockResolvedValueOnce(2);
  expect((await request()).json).toHaveBeenCalledWith({ revision: 2 });
  expect(editPricing).toHaveBeenCalledWith("test", { revision: 1 });
});

it.each([
  ["42501", 403, "denied"],
  ["CR003", 409, "stale"],
  ["invalid_input", 400, "invalid"],
  ["auth_unavailable", 503, "retry"],
  ["unknown", 500, "unexpected"],
])("keeps pricing details out of %s errors", async (code, status, kind) => {
  vi.mocked(editPricing).mockRejectedValueOnce({ code, message: "sensitive", path: "private" });
  const res = await request();
  expect(res.status).toHaveBeenCalledWith(status);
  expect(res.json).toHaveBeenCalledWith({ kind });
});
