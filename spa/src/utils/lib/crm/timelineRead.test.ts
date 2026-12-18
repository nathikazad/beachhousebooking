import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { filterEvents, noFilters } from "./eventFilters";
import { listTimeline } from "./timeline";

function pagedClient(failAfterFirst = false) {
  const transport = vi.fn(async (url: URL | RequestInfo) => {
    const { pathname, searchParams } = new URL(String(url));
    if (pathname.endsWith("/crm_current_staff")) return Response.json({ id: "rep" });
    expect(searchParams.get("select")).toContain("estimate_paise,quote_needs_review");
    expect(searchParams.get("select")).toContain("crm_visits(count)");
    expect(searchParams.get("plans.completed_visit_id")).toBe("is.null");
    expect(searchParams.get("plans.closed_by_event")).toBe("eq.false");
    expect(searchParams.get("select")).not.toMatch(/budget|note|promise|phone|visited_at/);
    const cursor = searchParams.get("id");
    expect(searchParams.get("order")).toBe("id.asc");
    if (cursor && failAfterFirst) return Response.json({ code: "network" }, { status: 503 });
    if (cursor === "gt.b") return Response.json([]);
    // Simulate a server cap even smaller than the requested page.
    return Response.json([
      {
        id: cursor ? "b" : "a",
        estimate_paise: cursor ? 0 : null,
        quote_needs_review: !cursor,
        plans: [{ count: cursor ? 1 : 0 }],
        crm_visits: [{ count: cursor ? 2 : 0 }],
        stage: cursor ? "new_inquiry" : "lost",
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
  expect(rows.map((row) => row.quoteNeedsReview)).toEqual([true, false]);
  expect(rows.map((row) => row.estimatePaise)).toEqual([null, 0]);
  expect(rows.map((row) => row.visit)).toEqual([
    { completed: 0, scheduled: false },
    { completed: 2, scheduled: true },
  ]);
  expect(rows[0]).not.toHaveProperty("crm_visits");
  expect(transport).toHaveBeenCalledTimes(4);
});
it("rejects a partial timeline if a later page fails", async () => {
  await expect(listTimeline(pagedClient(true).client, "rep")).rejects.toMatchObject({ code: "network" });
});
it("finds later daily results even when the first database page is entirely Lost", async () => {
  const rows = await listTimeline(pagedClient().client, "rep");
  expect(filterEvents(rows, noFilters).matches.map((row) => row.id)).toEqual(["b"]);
  const history = filterEvents(rows, { ...noFilters, stage: ["lost"] });
  expect(history.matches.map((row) => row.id)).toEqual(["a"]);
});
it("does not publish one staff member's result to another session", async () => {
  await expect(listTimeline(pagedClient().client, "different")).rejects.toMatchObject({ code: "42501" });
});
