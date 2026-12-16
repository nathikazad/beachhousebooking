import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { listTimeline } from "./timeline";

function pagedClient(failAfterFirst = false) {
  const transport = vi.fn(async (url: URL | RequestInfo) => {
    const { pathname, searchParams } = new URL(String(url));
    if (pathname.endsWith("/crm_current_staff")) return Response.json({ id: "rep" });
    if (searchParams.get("select") === "id,crm_visits(count)") {
      expect(searchParams.get("id")).toBe("in.(a,b)");
      const skip = Number(searchParams.get("offset"));
      return Response.json([{ id: skip ? "b" : "a", crm_visits: [{ count: skip ? 2 : 0 }] }], {
        headers: { "content-range": skip + "-" + skip + "/2" },
      });
    }
    expect(searchParams.get("select")).toContain("estimate_paise");
    expect(searchParams.get("select")).not.toMatch(/budget|notes|promise/);
    const cursor = searchParams.get("id");
    expect(searchParams.get("order")).toBe("id.asc");
    if (cursor && failAfterFirst) return Response.json({ code: "network" }, { status: 503 });
    if (cursor === "gt.b") return Response.json([]);
    // Simulate a server cap even smaller than the requested page.
    return Response.json([
      {
        id: cursor ? "b" : "a",
        estimate_paise: cursor ? 0 : null,
        stage: "new_inquiry",
        owner_staff_id: "rep",
        owner: { display_name: "Staff" },
        contacts: [{ person: { full_name: "Customer" } }],
        functions: [{ name: "Wedding", position: 1, event_date: null }],
      },
    ]);
  });
  const client = createClient("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: transport },
  });
  return { client, transport };
}

it("pages through a low server cap and checks access at the end", async () => {
  const { client, transport } = pagedClient();
  const rows = await listTimeline(client, "rep");
  expect(rows.map((row) => row.id)).toEqual(["a", "b"]);
  expect(rows.map((row) => row.estimatePaise)).toEqual([null, 0]);
  expect(rows.map((row) => row.visit?.completed)).toEqual([0, 2]);
  expect(transport).toHaveBeenCalledTimes(6);
});
it("rejects a partial timeline if a later page fails", async () => {
  await expect(listTimeline(pagedClient(true).client, "rep")).rejects.toMatchObject({ code: "network" });
});
it("does not publish one staff member's result to another session", async () => {
  await expect(listTimeline(pagedClient().client, "different")).rejects.toMatchObject({ code: "42501" });
});
