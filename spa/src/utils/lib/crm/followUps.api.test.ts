import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, expect, it, vi } from "vitest";
import handler from "../../../pages/api/crm/follow-ups";
import { changeFollowUp } from "./followUps.server";

vi.mock("./followUps.server", () => ({ changeFollowUp: vi.fn() }));

const status = vi.fn().mockReturnThis();
const setHeader = vi.fn();
const json = vi.fn();
const end = vi.fn();
const response = { status, setHeader, json, end } as unknown as NextApiResponse;
const request = {
  method: "POST",
  headers: { authorization: "Bearer fixture" },
  body: { operation: "edit" },
} as NextApiRequest;
beforeEach(() => vi.clearAllMocks());

it("allows only POST and requires a bearer before running the change", async () => {
  await handler({ ...request, method: "GET" } as NextApiRequest, response);
  expect(setHeader).toHaveBeenCalledWith("Allow", "POST");
  expect(status).toHaveBeenCalledWith(405);
  await handler({ ...request, headers: {} } as NextApiRequest, response);
  expect(status).toHaveBeenCalledWith(401);
  expect(changeFollowUp).not.toHaveBeenCalled();
});

it.each([
  ["CR002", 409, "changed_retry"],
  ["auth_unavailable", 503, "retry"],
  ["CR003", 409, "stale"],
  ["CR001", 409, "needs_follow_up"],
  ["42501", 403, "denied"],
  ["23503", 400, "invalid"],
  ["other", 500, "unexpected"],
] as const)("returns a safe category for %s", async (code, http, kind) => {
  vi.mocked(changeFollowUp).mockRejectedValueOnce({ code, detail: "private text" });
  await handler(request, response);
  expect(changeFollowUp).toHaveBeenCalledWith("fixture", request.body);
  expect(setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  expect(status).toHaveBeenCalledWith(http);
  expect(json).toHaveBeenCalledWith({ kind });
});
