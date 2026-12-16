import { expect, it, vi } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import matches from "../../../pages/api/crm/matches";
import { checkInquiry } from "./matching.server";

vi.mock("./matching.server", () => ({ checkInquiry: vi.fn() }));
const contacts = [{ key: "primary", full_name: "Demo", phone: "9876543210" }];
async function request(method = "POST", authorization = "Bearer test") {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), end: vi.fn(), setHeader: vi.fn() };
  await matches(
    { method, headers: { authorization }, body: contacts } as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}

it("keeps numbers out of the URL and requires an authenticated POST", async () => {
  expect((await request("GET")).status).toHaveBeenCalledWith(405);
  expect((await request("POST", "")).status).toHaveBeenCalledWith(401);
  expect(checkInquiry).not.toHaveBeenCalled();
  const empty = { snapshot: "a".repeat(64), people: [], events: [] };
  vi.mocked(checkInquiry).mockResolvedValueOnce(empty);
  expect((await request()).json).toHaveBeenCalledWith(empty);
  expect(checkInquiry).toHaveBeenCalledWith("test", contacts);
});
it.each([
  ["42501", 403, "denied"],
  ["invalid_input", 400, "invalid"],
  ["auth_unavailable", 503, "retry"],
  ["unknown", 500, "unexpected"],
])("returns a safe error instead of an empty result for %s", async (code, status, kind) => {
  vi.mocked(checkInquiry).mockRejectedValueOnce({ code, message: "sensitive" });
  const res = await request();
  expect(res.status).toHaveBeenCalledWith(status);
  expect(res.json).toHaveBeenCalledWith({ kind });
});
