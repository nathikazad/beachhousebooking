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
const command = {
  event_id: randomUUID(),
  request_id: randomUUID(),
  body: "  Call\ntomorrow  ",
};

it("accepts the complete final emoji at the limit and rejects a single extra unit", () => {
  const body = "x".repeat(PROGRESS_LIMIT - 3) + "\n💬";
  expect(parseProgress({ ...command, body }).body).toBe(body);
  expect(() => parseProgress({ ...command, body: "x" + body })).toThrow("invalid_input");
  expect(() => parseProgress({ ...command, body: body + "\n" })).toThrow("invalid_input");
});

it("accepts only an identified submission and trimmed private text", () => {
  expect(parseProgress(command).body).toBe("Call\ntomorrow");
  expect(parseProgress({ ...command, body: "नमस्ते 💬" }).body).toBe("नमस्ते 💬");
  for (const bad of [
    { body: "\u200b \u2800\ufeff\u200d" },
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
  const send = async (method: string, authorization?: string) => {
    const response = {
      setHeader: vi.fn(),
      status: vi.fn().mockReturnThis(),
      end: vi.fn(),
      json: vi.fn(),
    };
    await progress(
      { method, headers: { authorization }, body: command } as NextApiRequest,
      response as unknown as NextApiResponse,
    );
    return response;
  };
  expect((await send("GET")).status).toHaveBeenCalledWith(405);
  expect((await send("POST")).status).toHaveBeenCalledWith(401);
  expect(postProgress).not.toHaveBeenCalled();
  vi.mocked(postProgress).mockRejectedValueOnce({
    code: "CR002",
    detail: command.body,
  });
  const response = await send("POST", "Bearer synthetic");
  expect(response.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  expect(postProgress).toHaveBeenCalledWith("synthetic", command);
  expect(response.status).toHaveBeenCalledWith(409);
  expect(response.json).toHaveBeenCalledWith({ kind: "changed_retry" });
});
