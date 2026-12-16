import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { listSearchContacts } from "./searchContacts";

function pagedClient(failure?: "network" | "hidden" | "revoked") {
  return createClient("http://127.0.0.1:1", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const { pathname, searchParams } = new URL(String(input));
        if (pathname.endsWith("/crm_current_staff"))
          return Response.json({ id: failure === "revoked" ? "b" : "a" });
        expect(pathname).toBe("/rest/v1/crm_event_contacts");
        expect(searchParams.get("order")).toBe("id.asc");
        const after = searchParams.get("id");
        if (after && failure === "network") return Response.json({ code: "failed" }, { status: 500 });
        const start = after ? Number(after.slice(3)) + 1 : 0;
        // The server may cap responses below the requested page size.
        return Response.json(
          Array.from({ length: Math.min(400, 1001 - start) }, (_, i) => ({
            id: String(start + i),
            event_id: "event",
            is_primary: i === 0,
            person: failure === "hidden" ? null : { full_name: "Example", phone_e164: "+919123456780" },
          })),
        );
      },
    },
  });
}

it("reads every contact even past the server's page limit", async () => {
  const links = await listSearchContacts(pagedClient(), "a");
  expect(links).toHaveLength(1001);
  expect(links[1000].id).toBe("1000");
});
it("never publishes a partial or previous staff member's contact list", async () => {
  await expect(listSearchContacts(pagedClient("network"), "a")).rejects.toMatchObject({ code: "failed" });
  await expect(listSearchContacts(pagedClient("hidden"), "a")).rejects.toThrow("Incomplete");
  await expect(listSearchContacts(pagedClient("revoked"), "a")).rejects.toMatchObject({ code: "42501" });
});

it("stops before downloading another page when search is cleared", async () => {
  const controller = new AbortController();
  let pages = 0;
  const client = createClient("http://127.0.0.1:1", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (_, init) => {
        pages++;
        expect(init?.signal).toBe(controller.signal);
        controller.abort();
        return Response.json([{ id: "a", event_id: "one", person: { full_name: "Example" } }]);
      },
    },
  });
  await expect(listSearchContacts(client, "staff", controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(pages).toBe(1);
});
