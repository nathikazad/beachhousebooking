import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { getCurrentStaff, listActiveStaff } from "./reads";

it("resolves staff under one account even if the session changes between requests", async () => {
  const identities = [
    { id: crypto.randomUUID(), auth_user_id: crypto.randomUUID(), active: true, display_name: "A" },
    { id: crypto.randomUUID(), auth_user_id: crypto.randomUUID(), active: true, display_name: "B" },
  ];
  let account = 0;
  const transport = vi.fn(async () => {
    const row = identities[account];
    account = 1;
    return new Response(JSON.stringify(row), { headers: { "Content-Type": "application/json" } });
  });
  const client = createClient("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: transport },
  });
  expect(await getCurrentStaff(client)).toEqual(identities[0]);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(await getCurrentStaff(client)).toEqual(identities[1]);
  expect(transport).toHaveBeenCalledTimes(2);
});

it("continues past a shorter PostgREST cap when staff names tie", async () => {
  const rows = ["a", "b", "c"].map((id) => ({ id, display_name: "Alex", active: true }));
  const offsets: number[] = [];
  const client = createClient("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        expect(url.searchParams.get("order")).toBe("display_name.asc,id.asc");
        expect(url.searchParams.get("active")).toBe("eq.true");
        expect(new Headers(init?.headers).get("Prefer")).toContain("count=exact");
        const offset = Number(url.searchParams.get("offset"));
        offsets.push(offset);
        return Response.json(rows.slice(offset, offset + 2), {
          headers: { "Content-Range": offset + "-" + Math.min(offset + 1, 2) + "/3" },
        });
      },
    },
  });
  expect(await listActiveStaff(client)).toEqual(rows);
  expect(offsets).toEqual([0, 2]);
});
