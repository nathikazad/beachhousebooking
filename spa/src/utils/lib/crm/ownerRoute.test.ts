import type { NextApiRequest, NextApiResponse } from "next";
import { expect, it, vi } from "vitest";
import owner from "../../../pages/api/crm/owner";
import { parseOwnerChange } from "./contracts";
import { changeOwner } from "./events.server";

vi.mock("./events.server", async (original) => ({
  ...(await original<typeof import("./events.server")>()),
  changeOwner: vi.fn(),
}));

const body = {
  event_id: crypto.randomUUID(),
  revision: 1,
  request_id: crypto.randomUUID(),
  owner_staff_id: crypto.randomUUID(),
};

it("accepts only the event, active owner candidate, revision and retry ID", () => {
  expect(parseOwnerChange(body)).toEqual(body);
  for (const input of [
    { actor_staff_id: body.owner_staff_id },
    { work_id: body.event_id },
    { revision: "1" },
    { owner_staff_id: null },
    { request_id: "missing" },
  ])
    expect(() => parseOwnerChange({ ...body, ...input })).toThrow("invalid_input");
});

it("requires POST and a staff bearer, returning only the conflict category", async () => {
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  const call = (method: string, authorization?: string) =>
    owner({ method, headers: { authorization }, body } as NextApiRequest, res as unknown as NextApiResponse);
  await call("GET");
  expect(res.status).toHaveBeenCalledWith(405);
  await call("POST");
  expect(res.status).toHaveBeenCalledWith(401);
  expect(changeOwner).not.toHaveBeenCalled();
  vi.mocked(changeOwner).mockRejectedValueOnce({ code: "CR003", detail: "private" });
  await call("POST", "Bearer fixture");
  expect(changeOwner).toHaveBeenCalledWith("fixture", body);
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith({ kind: "stale" });
});
