import { listTimeline, groupEvents } from "./timeline";
// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { indiaDate, staffLabel } from "./workspace";
import { listReminders, groupToday, type Reminder } from "./today";
import { ensureCrmWorker } from "./browser";
import manifest from "../../../../public/crm/manifest.json";
import booking from "../../../../public/manifest.json";

it("uses the India day either side of midnight", () => {
  expect(indiaDate(new Date("2026-12-17T18:29:59Z"))).toBe("2026-12-17");
  expect(indiaDate(new Date("2026-12-17T18:30:00Z"))).toBe("2026-12-18");
});
it("normalizes only legacy display labels", () => {
  expect(["Thejas", "Tejas", "Yasmeen", "Yasmin", "Demo Tejas"].map(staffLabel)).toEqual([
    "Tejas",
    "Tejas",
    "Yasmin",
    "Yasmin",
    "Demo Tejas",
  ]);
});
it("keeps the original Booking launch and takes over from an installed root before access", async () => {
  expect(booking.start_url).toBe("/");
  expect(booking.scope).toBe("/");
  expect(manifest).toMatchObject({ id: "/crm", scope: "/crm", start_url: "/crm", display: "standalone" });
  const workers = Object.assign(new EventTarget(), {
    controller: { scriptURL: location.origin + "/sw.js" },
    register: vi.fn(),
  });
  const ready = vi.fn();
  const pending = ensureCrmWorker(workers as unknown as ServiceWorkerContainer).then(ready);
  await Promise.resolve();
  expect(workers.register).toHaveBeenCalledWith(location.origin + "/crm-worker.js", {
    scope: manifest.scope,
  });
  expect(ready).not.toHaveBeenCalled();
  workers.controller.scriptURL = location.origin + "/crm-worker.js";
  workers.dispatchEvent(new Event("controllerchange"));
  await pending;
  expect(ready).toHaveBeenCalledOnce();
});

it("fetches all event and reminder pages before sorting, including an early wedding after the cap", async () => {
  const requests: URL[] = [];
  const client = createClient("http://127.0.0.1:1", "fixture", {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        requests.push(url);
        if (url.pathname.endsWith("/crm_current_staff")) return Response.json({ id: "staff" });
        const cursor = url.searchParams.get("id");
        const last = url.searchParams.get("or")?.match(/id\.gt\.([0-9]+)/)?.[1];
        const offset = last
          ? Number(last) + 1
          : cursor
            ? Number(cursor.slice(3)) + 1
            : Number(url.searchParams.get("offset"));
        const limit = Number(url.searchParams.get("limit"));
        const data = Array.from({ length: Math.min(1001 - offset, limit) }, (_, i) => ({
          id: String(offset + i),
          plans: [{ count: 0 }],
          offers: [{ count: 0 }],
          crm_visits: offset + i === 1000 ? [] : [{ count: 0 }],
          due_at: "2026-12-17T10:00:00Z",
          ...(url.pathname.endsWith("/crm_follow_ups") && {
            event: { revision: 1, functions: [], function_total: [{ count: 0 }], contacts: [] },
          }),
          contacts: [{ person: { full_name: "Customer" } }],
          owner: { display_name: "Owner" },
          revision: 1,
          function_total: [{ count: 1 }],
          functions: [
            { name: "Wedding", position: 1, event_date: offset + i === 1000 ? "2026-12-18" : null },
          ],
        }));
        return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
      },
    },
  });
  const events = await listTimeline(client, "staff");
  expect(events).toHaveLength(1001);
  expect(events[1000].visit).toBeNull();
  expect(groupEvents(events, "2026-12-17")[0].rows[0].id).toBe("1000");
  // Five data pages, the empty page and one final access check.
  expect(requests).toHaveLength(7);
  expect(requests.pop()?.pathname).toMatch(/\/crm_current_staff$/);
  for (const page of requests) expect(page.searchParams.get("select")).toContain("crm_visits(count)");
  expect(requests.splice(0).map((r) => r.searchParams.get("id"))).toEqual([
    null,
    "gt.249",
    "gt.499",
    "gt.749",
    "gt.999",
    "gt.1000",
  ]);
  expect(await listReminders(client, "staff", new Date("2026-12-17T00:00:00+05:30"))).toHaveLength(1001);
  expect(requests).toHaveLength(3);
  expect(requests[1].searchParams.get("or")).toContain("id.gt.499");
  expect(requests[2].searchParams.get("or")).toContain("id.gt.999");
  expect(requests[0].searchParams.get("order")).toBe("due_at.asc,id.asc");
  expect(requests[0].searchParams.get("due_at")).toBe("lt.2026-12-17T18:30:00.000Z");
});
it("groups past visits as overdue at India midnight", () => {
  const reminders = [
    { due_at: "2026-12-17T18:29:59Z", task: "visit" },
    { due_at: "2026-12-17T18:30:00Z", task: "call" },
    { due_at: "2026-12-17T18:31:00Z", task: "visit" },
  ];
  const groups = groupToday(reminders, new Date("2026-12-18T00:00:00+05:30"));
  expect(groups.overdue).toEqual([reminders[0]]);
  expect(groups.today).toEqual([reminders[1], reminders[2]]);
});
