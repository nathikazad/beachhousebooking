import { it, expect, vi } from "vitest";
import { Readable } from "node:stream";
import type { NextApiRequest, NextApiResponse } from "next";
import photos from "../../../pages/api/crm/photos";
import { maxPhotoBytes } from "./photos";

const draft = crypto.randomUUID();
async function run(
  method: string,
  query: Record<string, string | string[]> = {},
  data: Buffer[] = [],
  authorization = "Bearer mock",
) {
  const req = Object.assign(Readable.from(data), {
    method,
    query,
    headers: { authorization },
  }) as unknown as NextApiRequest;
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn(), end: vi.fn() };
  await photos(req, res as unknown as NextApiResponse);
  return res;
}
it.each(["GET", "POST", "PUT", "DELETE"])(
  "requires bearer authentication on %s and prohibits caching",
  async (method) => {
    const res = await run(method, { draft, side: "front" }, [], "");
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    expect(res.setHeader).toHaveBeenCalledWith("X-Content-Type-Options", "nosniff");
    expect(res.json).toHaveBeenCalledWith({ kind: "denied" });
  },
);
it("bounds streamed bodies without trusting content length", async () => {
  const res = await run("PUT", { draft, side: "front", version: "1" }, [
    Buffer.alloc(maxPhotoBytes),
    Buffer.alloc(1),
  ]);
  expect(res.status).toHaveBeenCalledWith(413);
});
it.each([
  { side: ["front", "back"] },
  { side: "other" },
  { side: "back", version: "0" },
  { side: "front", draft: "no" },
])("rejects malformed page input", async (values) => {
  const res = await run("PUT", { draft, version: "1", ...values });
  expect(res.status).toHaveBeenCalledWith(400);
});
