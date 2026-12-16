import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import progress from "../../../pages/api/crm/progress";
import { parseProgress, PROGRESS_LIMIT } from "./contracts";
import { postProgress } from "./events.server";

vi.mock("./events.server", async (load) => ({
  ...(await load<typeof import("./events.server")>()),
  postProgress: vi.fn(),
}));
const command = { event_id: randomUUID(), request_id: randomUUID(), body: "  Call\ntomorrow  " };

it("accepts only an identified submission and trimmed private text", () => {
  expect(parseProgress(command).body).toBe("Call\ntomorrow");
  for (const bad of [
    { body: " \n\t" },
    { body: 1 },
    { body: null },
    { body: "x".repeat(PROGRESS_LIMIT + 1) },
    { event_id: "" },
    { request_id: undefined },
    { actor_staff_id: randomUUID() },
    { occurred_at: "2026-01-01" },
    { body: "x\u0000" },
  ])
    expect(() => parseProgress({ ...command, ...bad })).toThrow("invalid_input");
});

it("accepts only authenticated POST and returns safe private failures", async () => {
  const response = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  const send = (method: string, authorization?: string) =>
    progress(
      { method, headers: { authorization }, body: command } as NextApiRequest,
      response as unknown as NextApiResponse,
    );
  await send("GET");
  expect(response.status).toHaveBeenCalledWith(405);
  await send("POST");
  expect(response.status).toHaveBeenCalledWith(401);
  expect(postProgress).not.toHaveBeenCalled();
  vi.mocked(postProgress).mockRejectedValueOnce({ code: "CR002", detail: command.body });
  await send("POST", "Bearer synthetic");
  expect(response.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  expect(postProgress).toHaveBeenCalledWith("synthetic", command);
  expect(response.status).toHaveBeenCalledWith(409);
  expect(response.json).toHaveBeenCalledWith({ kind: "changed_retry" });
});
