import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { getCurrentStaff } from "./reads";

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
