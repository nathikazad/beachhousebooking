import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import photoRoute from "../../../pages/api/crm/photos";
import scan from "../../../pages/api/crm/scan";
import { beginPhotos, lockDraft, readOriginal } from "./photos.server";
import { readForm } from "./scan.server";
import { readImages, VisionFailure } from "./vision.server";

vi.mock("./photos.server", () => ({ beginPhotos: vi.fn(), lockDraft: vi.fn(), readOriginal: vi.fn() }));
vi.mock("./events.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./events.server")>()),
  asStaff: async (_: string, op: () => Promise<unknown>) => op(),
}));
vi.mock("./vision.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./vision.server")>()),
  readImages: vi.fn(),
}));
const photos = { draft_id: crypto.randomUUID(), front: 1, back: 2 };
beforeEach(() => {
  vi.stubEnv("CRM_VISION_LOCAL_PORT", "18924");
  vi.stubEnv("CRM_VISION_MODE", undefined);
  vi.mocked(readOriginal).mockImplementation(async (_db, _id, side) => ({
    bytes: Buffer.from(side),
    version: photos[side],
    mime: "image/png",
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function response() {
  return Object.assign(new EventEmitter(), {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
    end: vi.fn(),
  });
}
async function request({
  body = photos as unknown,
  method = "POST",
  authorization = "Bearer synthetic",
  res = response(),
  route = scan,
} = {}) {
  await route(
    { body, method, headers: { authorization } } as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  expect(res.listenerCount("close")).toBe(0);
  return { status: res.status.mock.calls[0]?.[0], body: res.json.mock.calls[0]?.[0] };
}

it("only discloses a boolean reader capability after draft creation", async () => {
  const draft_id = photos.draft_id;
  vi.mocked(beginPhotos).mockResolvedValue(draft_id);
  const create = () => request({ body: {}, route: photoRoute });
  expect(await create()).toEqual({ status: 201, body: { draft_id, scan_available: true } });
  vi.stubEnv("CRM_VISION_LOCAL_PORT", undefined);
  expect(await create()).toEqual({ status: 201, body: { draft_id, scan_available: false } });
  vi.stubEnv("CRM_VISION_MODE", "approved-https");
  vi.stubEnv("CRM_VISION_HTTPS_ORIGIN", "malformed");
  vi.stubEnv("CRM_VISION_MODEL", "synthetic");
  vi.stubEnv("CRM_VISION_API_KEY", "test-only");
  expect(await create()).toEqual({ status: 201, body: { draft_id, scan_available: false } });
  vi.stubEnv("CRM_VISION_HTTPS_ORIGIN", "https://example.invalid");
  expect(await create()).toEqual({ status: 201, body: { draft_id, scan_available: true } });
  vi.mocked(beginPhotos).mockRejectedValueOnce({ code: "42501" });
  expect(await create()).toEqual({ status: 403, body: { kind: "denied" } });
});

it("still checks access and versions without loading originals when reading is disabled", async () => {
  vi.stubEnv("CRM_VISION_LOCAL_PORT", undefined);
  vi.mocked(lockDraft).mockRejectedValueOnce({ code: "42501" });
  expect(await request()).toEqual({ status: 403, body: { kind: "denied" } });
  expect(readOriginal).not.toHaveBeenCalled();
  expect((await request({ body: { ...photos, back: 3 } })).status).toBe(400);
  expect(await request()).toEqual({ status: 503, body: { kind: "unavailable" } });
  expect(vi.mocked(readOriginal).mock.calls.every(([, , , thumb]) => thumb)).toBe(true);
  expect(readImages).not.toHaveBeenCalled();
});

it("allows an injected reader to receive both originals without server configuration", async () => {
  vi.stubEnv("CRM_VISION_LOCAL_PORT", undefined);
  const reader = vi.fn().mockRejectedValue(new VisionFailure("invalid"));
  await expect(readForm("synthetic", photos, reader)).rejects.toMatchObject({ kind: "invalid" });
  expect(reader).toHaveBeenCalledWith(Buffer.from("front"), Buffer.from("back"), expect.any(AbortSignal));
  expect(vi.mocked(readOriginal).mock.calls.every(([, , , thumb]) => !thumb)).toBe(true);
});

it("allows only authenticated two-sided selections and never discloses upstream errors", async () => {
  expect((await request({ method: "GET" })).status).toBe(405);
  expect((await request({ authorization: "" })).status).toBe(401);
  expect((await request({ body: { ...photos, side: "front" } })).status).toBe(400);
  expect(lockDraft).not.toHaveBeenCalled();
  const canary = "private-canary";
  const logger = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(readImages)
    .mockRejectedValueOnce(Error(canary))
    .mockResolvedValueOnce({ contacts: canary })
    .mockRejectedValueOnce(new VisionFailure("unsupported"));
  for (const status of [503, 422, 415]) {
    const result = await request();
    expect(result.status).toBe(status);
    expect(JSON.stringify(result)).not.toContain(canary);
  }
  expect(logger).not.toHaveBeenCalled();
});
it("withholds a successful reading if access is revoked during inference", async () => {
  vi.mocked(lockDraft).mockResolvedValueOnce(undefined).mockRejectedValueOnce({ code: "42501" });
  vi.mocked(readImages).mockResolvedValueOnce({
    pages: { front: "read", back: "unreadable" },
    inquiry: { notes: { raw: "private-canary", side: "front", uncertain: false } },
    contacts: [],
    functions: [],
    prices: [],
    quote: {},
    next_steps: [],
    progress: [],
  });
  expect(await request()).toEqual({ status: 403, body: { kind: "denied" } });
  expect(readImages).toHaveBeenCalledTimes(1);
});

function pendingReader() {
  vi.mocked(readImages).mockImplementationOnce(
    (_front, _back, signal) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
  );
}

it("aborts the reader at 45 seconds and returns a timeout", async () => {
  vi.useFakeTimers();
  pendingReader();
  const result = request();
  await vi.advanceTimersByTimeAsync(44_999);
  const signal = vi.mocked(readImages).mock.calls[0][2];
  expect(signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(signal.aborted).toBe(true);
  expect(await result).toEqual({ status: 504, body: { kind: "timeout" } });
});

it("stops before dispatch when the response closes during draft lookup", async () => {
  const res = response();
  vi.mocked(lockDraft).mockImplementationOnce(async () => {
    res.emit("close");
  });
  await request({ res });
  expect(readOriginal).not.toHaveBeenCalled();
  expect(readImages).not.toHaveBeenCalled();
  expect(res.status).not.toHaveBeenCalled();
});

it("cancels an in-flight reader on disconnect without writing a response or keeping its timer", async () => {
  vi.useFakeTimers();
  pendingReader();
  const res = response();
  const result = request({ res });
  await vi.advanceTimersByTimeAsync(0);
  const signal = vi.mocked(readImages).mock.calls[0][2];
  res.emit("close");
  expect(signal.aborted).toBe(true);
  await result;
  expect(res.status).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
