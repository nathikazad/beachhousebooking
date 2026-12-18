import { afterEach, expect, it, vi } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import { createClient } from "@supabase/supabase-js";
import handler from "../../../pages/api/crm/visits";
import deleteHandler from "../../../pages/api/crm/visits/delete";
import { CrmInputError } from "./contracts";
import { asStaff } from "./events.server";
import {
  deleteVisit,
  loadVisitIndicators,
  parseVisit,
  parseVisitDeletion,
  visitFields,
  visitInstant,
  visitTime,
} from "./visits";

vi.mock("./events.server", async (original) => ({
  ...(await original<typeof import("./events.server")>()),
  asStaff: vi.fn(),
}));

const now = new Date("2026-12-17T18:35:00Z");
const input = {
  event_id: crypto.randomUUID(),
  request_id: crypto.randomUUID(),
  visited_at: visitInstant("2026-12-18", "00:05"),
  note: "   ",
};
it("round trips India midnight across the UTC date and accepts exactly now", () => {
  expect(visitFields(now)).toEqual({ date: "2026-12-18", time: "00:05" });
  expect(visitTime(now.toISOString(), now)).toBe("18 Dec · 12:05 am");
  expect(visitTime(now.toISOString(), new Date("2026-12-31T19:00Z"))).toBe("18 Dec 2026 · 12:05 am");
  expect(parseVisit({ ...input, note: "x".repeat(2000) }, now).note).toHaveLength(2000);
  expect(parseVisit(input, now)).toEqual({ ...input, note: null });
  expect(parseVisit({ ...input, note: "  Another visit " }, now).note).toBe("Another visit");
});
it.each([
  { visited_at: "2026-12-18T00:06+05:30" },
  { visited_at: "2026-01-01T10:00" },
  { visited_at: "2026-02-29T12:00Z" },
  { visited_at: "2026-01-01T24:00Z" },
  { visited_at: undefined },
  { note: 12 },
  { note: "x".repeat(2001) },
  { note: "a\u0000b" },
  { actor_staff_id: crypto.randomUUID() },
  { number: 42 },
  { kind: "visit_completed" },
  { event_id: "bad" },
  { request_id: null },
])("rejects invalid or untrusted fields %j", (fields) => {
  expect(() => parseVisit({ ...input, ...fields }, now)).toThrow(CrmInputError);
});

it("batches counts by parent and leaves inaccessible events unavailable", async () => {
  const ids = Array.from({ length: 201 }, () => crypto.randomUUID());
  const transport = vi.fn(async (url: RequestInfo | URL) => {
    const query = new URL(String(url)).searchParams;
    expect(query.get("select")).toBe("id,crm_visits(count),plans:crm_visit_appointments(count)");
    expect(query.get("plans.completed_visit_id")).toBe("is.null");
    expect(query.get("plans.closed_by_event")).toBe("eq.false");
    // Deleted plans and deleted logged visits never count.
    expect(query.get("plans.deleted_at")).toBe("is.null");
    expect(query.get("crm_visits.deleted_at")).toBe("is.null");
    const keys = query.get("id")!.slice(4, -1).split(",");
    return Response.json(
      keys
        .filter((id) => id !== ids[0])
        .map((id) => ({ id, plans:[{count:id===ids[1]?1:0}], crm_visits: [{ count: id === ids[1] ? 2 : 0 }] })),
    );
  });
  const client = createClient("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: transport },
  });
  const result = await loadVisitIndicators(client, ids);
  expect(transport).toHaveBeenCalledTimes(3);
  expect(result.size).toBe(200);
  expect(result.has(ids[0])).toBe(false);
  expect(result.get(ids[1])).toEqual({ completed: 2, scheduled: true });
  expect(result.get(ids[200])).toEqual({ completed: 0, scheduled: false });
});

async function call(method: string, authorization?: string, extra = {}) {
  const req = {
    method,
    headers: { authorization },
    body: { ...input, visited_at: "2024-12-12T08:45Z", ...extra },
  };
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  await handler(req as NextApiRequest, res as unknown as NextApiResponse);
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}
it("accepts only authenticated POST and never forwards a spoofed actor or raw failure", async () => {
  expect((await call("GET")).status).toHaveBeenCalledWith(405);
  expect((await call("POST")).status).toHaveBeenCalledWith(401);
  expect((await call("POST", "Bearer fixture", { recorded_by: input.event_id })).status).toHaveBeenCalledWith(
    400,
  );
  expect(asStaff).not.toHaveBeenCalled();
  vi.mocked(asStaff).mockRejectedValueOnce({ code: "CR002", detail: "private" });
  const res = await call("POST", "Bearer fixture");
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith({ kind: "changed_retry" });
});

afterEach(() => vi.unstubAllGlobals());
const removal = { event_id: input.event_id, request_id: crypto.randomUUID(), visit_id: crypto.randomUUID() };

it("deletes a logged visit by its ID alone", () => {
  expect(parseVisitDeletion(removal)).toEqual(removal);
  for (const extra of [
    { note: null },
    { number: 1 },
    { visited_at: input.visited_at },
    { deleted_by: crypto.randomUUID() },
    { visit_id: "1" },
    { request_id: null },
    { event_id: undefined },
  ])
    expect(() => parseVisitDeletion({ ...removal, ...extra })).toThrow(CrmInputError);
  expect(() => parseVisitDeletion(null)).toThrow(CrmInputError);
});

it("posts a visit deletion as the signed-in rep and maps each reply", async () => {
  const session = { user: { id: "rep" }, access_token: "token" };
  const client = { auth: { getSession: async () => ({ data: { session }, error: null }) } };
  const remove = (userId = "rep") => deleteVisit(client as never, userId, removal);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(await remove("someone-else")).toBe("denied");
  expect(fetch).not.toHaveBeenCalled();
  for (const [response, result] of [
    [Response.json({ visit_id: removal.visit_id, replayed: false }), "saved"],
    [Response.json({ visit_id: removal.visit_id, replayed: true }), "saved"],
    [Response.json({ kind: "denied" }, { status: 401 }), "denied"],
    [Response.json({ kind: "denied" }, { status: 403 }), "denied"],
    [Response.json({ kind: "stale" }, { status: 409 }), "conflict"],
    [Response.json({ kind: "invalid" }, { status: 400 }), "uncertain"],
    [Response.json({ kind: "retry" }, { status: 503 }), "uncertain"],
    [Response.json({}), "uncertain"],
  ] as const) {
    fetch.mockResolvedValueOnce(response);
    expect(await remove()).toBe(result);
  }
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe("/api/crm/visits/delete");
  expect(init).toMatchObject({
    method: "POST",
    headers: { Authorization: "Bearer token", "Content-Type": "application/json" },
  });
  expect(JSON.parse(init.body)).toEqual(removal);
});

it("accepts only an authenticated POST of the three IDs for deletion", async () => {
  const send = async (method: string, authorization?: string, body: unknown = removal) => {
    const req = { method, headers: { authorization }, body };
    const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
    await deleteHandler(req as NextApiRequest, res as unknown as NextApiResponse);
    expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    return res;
  };
  vi.mocked(asStaff).mockClear();
  expect((await send("GET")).status).toHaveBeenCalledWith(405);
  expect((await send("POST")).status).toHaveBeenCalledWith(401);
  expect((await send("POST", "Bearer fixture", { ...removal, number: 1 })).status).toHaveBeenCalledWith(400);
  expect(asStaff).not.toHaveBeenCalled();
  vi.mocked(asStaff).mockResolvedValueOnce({ visit_id: removal.visit_id, replayed: true });
  const ok = await send("POST", "Bearer fixture");
  expect(ok.status).toHaveBeenCalledWith(200);
  expect(ok.json).toHaveBeenCalledWith({ visit_id: removal.visit_id, replayed: true });
  vi.mocked(asStaff).mockRejectedValueOnce({ code: "CR003", detail: "private" });
  const stale = await send("POST", "Bearer fixture");
  expect(stale.status).toHaveBeenCalledWith(409);
  expect(stale.json).toHaveBeenCalledWith({ kind: "stale" });
});
