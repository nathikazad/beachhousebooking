import { afterEach, expect, it, vi } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import scan from "../../../pages/api/crm/scan";
import { lockDraft, readOriginal } from "./photos.server";
import { readImages, VisionFailure } from "./vision.server";

vi.mock("./photos.server", () => ({ lockDraft: vi.fn(), readOriginal: vi.fn() }));
vi.mock("./events.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./events.server")>()),
  asStaff: async (_: string, op: () => Promise<unknown>) => op(),
}));
vi.mock("./vision.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./vision.server")>()),
  readImages: vi.fn(),
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const photos = { draft_id: crypto.randomUUID(), front: 1, back: 2 };
async function request(body: unknown = photos, method = "POST", authorization = "Bearer synthetic") {
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn(), end: vi.fn() };
  await scan(
    { body, method, headers: { authorization } } as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0]?.[0] };
}
it("allows only authenticated two-sided selections and never discloses upstream errors", async () => {
  expect((await request(photos, "GET")).status).toBe(405);
  expect((await request(photos, "POST", "")).status).toBe(401);
  expect((await request({ ...photos, side: "front" })).status).toBe(400);
  expect(lockDraft).not.toHaveBeenCalled();
  const canary = "private-canary";
  const logger = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(readOriginal).mockImplementation(async (_db, _id, side) => ({
    bytes: Buffer.from(side),
    version: photos[side],
    mime: "image/png",
  }));
  vi.mocked(readImages)
    .mockRejectedValueOnce(Error(canary))
    .mockResolvedValueOnce({ contacts: canary })
    .mockRejectedValueOnce(new VisionFailure("unsupported"))
    .mockRejectedValueOnce(new VisionFailure("timeout"));
  for (const status of [503, 422, 415, 504]) {
    const result = await request();
    expect(result.status).toBe(status);
    expect(JSON.stringify(result)).not.toContain(canary);
  }
  expect(logger).not.toHaveBeenCalled();
});
it("withholds a successful reading if access is revoked during inference", async () => {
  vi.mocked(readOriginal).mockImplementation(async (_db, _id, side) => ({
    bytes: Buffer.from(side),
    version: photos[side],
    mime: "image/png",
  }));
  vi.mocked(lockDraft).mockResolvedValueOnce(undefined).mockRejectedValueOnce({ code: "42501" });
  vi.mocked(readImages).mockResolvedValueOnce({
    pages: { front: "read", back: "unreadable" },
    inquiry: { notes: { raw: "private-canary", side: "front", uncertain: false } },
    contacts: [],
    functions: [],
    quotes: [],
    next_steps: [],
    progress: [],
  });
  expect(await request()).toEqual({ status: 403, body: { kind: "denied" } });
  expect(readImages).toHaveBeenCalledTimes(1);
});
