import { vi, expect, it } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import events from "../../../pages/api/crm/events";
import { createEvent } from "./events.server";
vi.mock("./events.server", async (load) => ({
  ...(await load<typeof import("./events.server")>()),
  createEvent: vi.fn(),
}));

async function request(method = "POST", authorization = "Bearer test") {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), end: vi.fn(), setHeader: vi.fn() };
  await events(
    { method, headers: { authorization }, body: { draft: true } } as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}
it("requires POST and an explicit bearer token", async () => {
  expect((await request("GET")).status).toHaveBeenCalledWith(405);
  expect((await request("POST", "Basic test")).status).toHaveBeenCalledWith(401);
  expect(createEvent).not.toHaveBeenCalled();
  const result = { event_id: crypto.randomUUID(), replayed: false };
  vi.mocked(createEvent).mockResolvedValueOnce(result);
  expect((await request()).json).toHaveBeenCalledWith(result);
  expect(createEvent).toHaveBeenCalledWith("test", { draft: true });
});
it.each([
  ["42501", 403, "denied"],
  ["CR002", 409, "changed_retry"],
  ["23503", 400, "invalid"],
  ["auth_unavailable", 503, "retry"],
  ["unknown", 500, "unexpected"],
])("only returns the safe classification for %s", async (code, status, kind) => {
  vi.mocked(createEvent).mockRejectedValueOnce({ code, message: "sensitive" });
  const res = await request();
  expect(res.status).toHaveBeenCalledWith(status);
  expect(res.json).toHaveBeenCalledWith({ kind });
});

it("returns a safe input path and treats unsupported database text as editable", async () => {
  vi.mocked(createEvent)
    .mockRejectedValueOnce({ code: "invalid_input", path: "contacts[0].phone", message: "private" })
    .mockRejectedValueOnce({ code: "22P05" });
  expect((await request()).json).toHaveBeenCalledWith({ kind: "invalid", path: "contacts[0].phone" });
  expect((await request()).status).toHaveBeenCalledWith(400);
});
