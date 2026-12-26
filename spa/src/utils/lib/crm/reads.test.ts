import { createClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { getEvent, getCurrentStaff, listActiveStaff } from "./reads";

it("opens all siblings after a short embedded function page", async () => {
  const client = createClient("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const { searchParams } = new URL(String(input));
        if (searchParams.has("revision")) {
          expect(searchParams.get("revision")).toBe("eq.3");
          expect(searchParams.get("functions.offset")).toBe("1");
          expect(searchParams.get("select")).toContain("choices:crm_function_choices");
          return Response.json([{ functions: [{ name: "Reception", event_month: "2027-02" }] }]);
        }
        return Response.json([{
          id: "event", revision: 3, functions: [{ name: "Wedding" }], contacts: [], follow_ups: [], versions: [],
          current_quote_version_id: null, estimate_paise: null, function_total: [{ count: 2 }],
          contact_total: [{ count: 0 }], work_total: [{ count: 0 }], version_total: [{ count: 0 }],
        }]);
      },
    },
  });
  const event = await getEvent(client, "event");
  expect(event?.functions).toEqual([{ name: "Wedding" }, { name: "Reception", event_month: "2027-02" }]);
});

it.each([true, false])("distinguishes a missing function page from staff revocation (active=%s)", async (active) => {
  const client = createClient("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const { pathname, searchParams } = new URL(String(input));
        if (pathname.endsWith("/crm_current_staff")) return Response.json(active ? { id: "staff" } : []);
        if (searchParams.has("revision")) return Response.json([]);
        return Response.json([{ id: "e", revision: 4, functions: [{}], function_total: [{ count: 2 }] }]);
      },
    },
  });
  const event = getEvent(client, "e");
  if (active) await expect(event).rejects.toThrow("Incomplete event");
  else await expect(event).rejects.toMatchObject({ code: "42501" });
});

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

it.each([false, true])(
  "fills short embedded pages only from the same event revision (stale=%s)",
  async (stale) => {
    const calls: URL[] = [];
    const client = createClient("http://127.0.0.1:1", "test", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input) => {
          const url = new URL(String(input));
          calls.push(url);
          if (calls.length === 1)
            return Response.json([
              {
                id: "event",
                revision: 2,
                contacts: [{ id: "a" }],
                follow_ups: [{ id: "old", completed_at: "done" }],
                functions: [],
                current_quote_version_id: null, estimate_paise: null, versions: [],
                function_total: [{ count: 0 }], version_total: [{ count: 0 }],
                contact_total: [{ count: 2 }],
                work_total: [{ count: 2 }],
              },
            ]);
          expect(url.searchParams.get("revision")).toBe("eq.2");
          for (const list of ["contacts", "follow_ups"])
            expect(url.searchParams.get(list + ".offset")).toBe("1");
          return Response.json(
            stale
              ? []
              : [
                  {
                    contacts: [{ id: "b" }], versions: [],
                    follow_ups: [{ id: "open", completed_at: null, recipient_contact_id: "b" }],
                  },
                ],
          );
        },
      },
    });
    const event = getEvent(client, "event");
    if (stale) await expect(event).rejects.toThrow("Incomplete event");
    else
      expect(await event).toMatchObject({
        contacts: [{ id: "a" }, { id: "b" }],
        follow_ups: [{ id: "old" }, { id: "open", recipient_contact_id: "b" }],
      });
    expect(calls).toHaveLength(2);
  },
);

it.each([true, false])(
  "loads older current terms from the same revision across a short page (stale=%s)",
  async (stale) => {
    const client = createClient("http://127.0.0.1:1", "test", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input) => {
          const url = new URL(String(input));
          if (!url.searchParams.has("revision"))
            return Response.json([
              {
                revision: 3,
                current_quote_version_id: "old", estimate_paise: 1200, functions: [], contacts: [], follow_ups: [],
                versions: [{ id: "new", amount_paise: 1400 }],
                contact_total: [{ count: 0 }], work_total: [{ count: 0 }], function_total: [{ count: 0 }], version_total: [{ count: 2 }],
              },
            ]);
          expect(url.searchParams.get("revision")).toBe("eq.3");
          expect(url.searchParams.get("versions.offset")).toBe("1");
          expect(url.searchParams.get("select")).toContain("crm_quote_versions!crm_quote_event");
          return Response.json(stale ? [] : [{ versions: [{ id: "old", amount_paise: 1200 }], contacts: [], follow_ups: [] }]);
        },
      },
    });
    const event = getEvent(client, "event");
    if (stale) await expect(event).rejects.toThrow("Incomplete event");
    else expect(await event).toMatchObject({ quotes: [{ amount_paise: 1200 }], previous_quotes: [{ id: "new" }] });
  },
);

it("distinguishes the staff member who recorded a loss even when names normalize alike", async () => {
  const client = createClient("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/crm_staff")) {
          const team = [
            { id: "other-00000001", display_name: "Tejas" },
            { id: "rep-00000002", display_name: "Thejas" },
          ];
          const offset = Number(url.searchParams.get("offset"));
          return Response.json([team[offset]], { headers: { "Content-Range": offset + "-" + offset + "/2" } });
        }
        return Response.json([{
          id: "event", stage: "lost", revision: 2, contacts: [], follow_ups: [], current_quote_version_id: null, estimate_paise: null, versions: [], functions: [],
          losses: [{ kind: "no_response", actor_staff_id: "rep-00000002" }],
          function_total: [{ count: 0 }], version_total: [{ count: 0 }], contact_total: [{ count: 0 }], work_total: [{ count: 0 }],
        }]);
      },
    },
  });
  expect((await getEvent(client, "event"))?.loss?.actor.display_name).toBe("Tejas · 00000002");
});
