import { once } from "node:events";
import { createServer } from "node:http";
import { request as https } from "node:https";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { afterEach, expect, it, vi } from "vitest";
import { readImages } from "./vision.server";

vi.mock("node:https", () => ({
  request: vi.fn(() => {
    throw Error("no network");
  }),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
const picture = (background: string) =>
  sharp({ create: { width: 60, height: 80, channels: 3, background } })
    .withMetadata()
    .png()
    .toBuffer();

it("requires opt-in and only uses the configured HTTPS origin for a serverless reader", async () => {
  const bytes = await picture("white");
  const run = () => readImages(bytes, bytes, new AbortController().signal);
  vi.stubEnv("CRM_VISION_LOCAL_PORT", undefined);
  vi.stubEnv("CRM_VISION_MODE", undefined);
  vi.stubEnv("CRM_VISION_HTTPS_ORIGIN", "https://example.invalid");
  vi.stubEnv("CRM_VISION_MODEL", "synthetic");
  vi.stubEnv("CRM_VISION_API_KEY", "test-only");
  await expect(run()).rejects.toMatchObject({ kind: "unavailable" });
  vi.stubEnv("CRM_VISION_MODE", "approved-https");
  for (const origin of [
    "http://example.invalid",
    "https://example.invalid/path",
    "https://user@example.invalid",
  ]) {
    vi.stubEnv("CRM_VISION_HTTPS_ORIGIN", origin);
    await expect(run()).rejects.toMatchObject({ kind: "unavailable" });
  }
  expect(https).not.toHaveBeenCalled();
  vi.stubEnv("CRM_VISION_HTTPS_ORIGIN", "https://example.invalid");
  await expect(run()).rejects.toThrow("no network");
  expect(https).toHaveBeenCalledWith(
    new URL("https://example.invalid/v1/chat/completions"),
    expect.objectContaining({ method: "POST" }),
    expect.any(Function),
  );
});

it("sends two stripped copies over loopback, bounds the response and rejects redirects and incomplete JSON", async () => {
  const requests: { path?: string; auth?: string; body: string }[] = [];
  const reply = (finish_reason: string) =>
    JSON.stringify({ choices: [{ finish_reason, message: { content: '{"contacts":[]}' } }] });
  const replies: [number, string][] = [
    [200, reply("stop")],
    [307, ""],
    [415, ""],
    [200, "invalid"],
    [200, reply("length")],
    [200, "a".repeat(262145)],
  ];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ body, path: req.url, auth: req.headers.authorization });
    const next = replies.shift();
    if (next) res.writeHead(next[0], { Location: "https://example.invalid" }).end(next[1]);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    vi.stubEnv("CRM_VISION_LOCAL_PORT", String((server.address() as AddressInfo).port));
    const front = await picture("red"),
      back = await picture("blue");
    const run = (signal = new AbortController().signal) => readImages(front, back, signal);
    expect(await run()).toEqual({ contacts: [] });
    expect(requests[0].auth).toBeUndefined();
    expect(requests[0].path).toBe("/v1/chat/completions");
    const [prompt, a, b] = JSON.parse(requests[0].body).messages[0].content;
    expect(prompt.text).toContain("stay_requested");
    for (const [field, channel] of [
      [a, 0],
      [b, 2],
    ]) {
      const jpeg = Buffer.from(field.image_url.url.split(",")[1], "base64");
      expect((await sharp(jpeg).metadata()).exif).toBeUndefined();
      expect((await sharp(jpeg).raw().toBuffer())[channel]).toBeGreaterThan(245);
    }
    for (const kind of ["unavailable", "unsupported", "invalid", "invalid", "invalid"])
      await expect(run()).rejects.toMatchObject({ kind });
    await expect(run(AbortSignal.timeout(100))).rejects.toMatchObject({ name: "AbortError" });
    expect(https).not.toHaveBeenCalled();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
