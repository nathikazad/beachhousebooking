import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { belongsOnToday, dayEnd, groupToday, india, listReminders, listToday, type Reminder } from "./today";
import { listOwnerAppointments } from "./appointments";
import { parseFollowUpChange } from "./contracts";

const midnight = new Date("2026-12-17T18:30:00Z");
const task = (when: string): Reminder => ({
  due_at: when,
  id: crypto.randomUUID(),
  event_id: crypto.randomUUID(),
  task: "Call",
  completed_at: null,
  recipient_contact_id: null,
  recipient: { person: { full_name: "Bride" } },
  event: { revision: 1, functions: [], contacts: [] },
});
describe("India work day", () => {
  it("includes open reminders assigned to me before the next India midnight", () => {
    const now = new Date(+midnight - 1000);
    const mine = { assignee_staff_id: "me", due_at: new Date(+midnight - 1).toISOString() };
    expect(belongsOnToday(mine, "me", now)).toBe(true);
    expect(belongsOnToday(mine, "me", midnight)).toBe(true);
    expect(belongsOnToday(mine, "someone else", now)).toBe(false);
    expect(belongsOnToday({ ...mine, due_at: midnight.toISOString() }, "me", now)).toBe(false);
    expect(belongsOnToday({ ...mine, completed_at: now.toISOString() }, "me", now)).toBe(false);
    expect(belongsOnToday(undefined, "me", now)).toBe(false);
  });

  it("turns over at 18:30 UTC, even across a year boundary", () => {
    const prev = new Date(+midnight - 1);
    expect(dayEnd(prev)).toBe(+midnight);
    expect(india(prev).format("YYYY-MM-DD HH:mm")).toBe("2026-12-17 23:59");
    expect(india(midnight).format("YYYY-MM-DD HH:mm")).toBe("2026-12-18 00:00");
    expect(india("2026-12-31T18:30Z").format("YYYY-MM-DD")).toBe("2027-01-01");
    const first = task(midnight.toISOString());
    const later = task("2026-12-18T00:05+05:30");
    expect(groupToday([first, later], prev)).toEqual({ overdue: [], today: [], wakeAt: +midnight });
    expect(groupToday([first, later], midnight)).toEqual({
      overdue: [],
      today: [first, later],
      wakeAt: +midnight + 1,
    });
    expect(groupToday([first, later], new Date(+midnight + 1))).toEqual({
      overdue: [first],
      today: [later],
      wakeAt: Date.parse(later.due_at) + 1,
    });
    expect(groupToday([], midnight)).toEqual({ overdue: [], today: [], wakeAt: dayEnd(midnight) });
  });
});

const command = {
  operation: "edit",
  request_id: crypto.randomUUID(),
  event_id: crypto.randomUUID(),
  work_id: crypto.randomUUID(),
  revision: 1,
  item: {
    task: "  revised  ",
    due_at: "2026-12-18T00:05+05:30",
  },
};
it("validates the operation without trusting the caller for identity or time zone", () => {
  expect((parseFollowUpChange(command).item as { task: string }).task).toBe("revised");
  for (const change of [
    { operation: "delete" },
    { work_id: undefined },
    { revision: "1" },
    { actor: "other" },
    { item: null },
    { item: { ...command.item, task: "x".repeat(2001) } },
    { item: { ...command.item, due_at: "2026-12-18T00:05" } },
    { operation: "add" },
  ])
    expect(() => parseFollowUpChange({ ...command, ...change })).toThrow("invalid_input");
  expect(parseFollowUpChange({ ...command, operation: "complete", item: null }).item).toBeNull();
});

it("continues past a smaller REST cap with stable order and a strict midnight boundary", async () => {
  const requests: URL[] = [];
  const client = createClient("http://127.0.0.1:1", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const url = new URL(String(input));
        requests.push(url);
        const offset = url.searchParams.has("or") ? 2 : 0;
        const data = Array.from({ length: Math.min(3 - offset, 2) }, (_, i) => ({
          id: String(offset + i),
          event: { revision: 1, contacts: [], functions: [], function_total: [{ count: 0 }] },
          due_at: midnight.toISOString(),
        }));
        return new Response(JSON.stringify(data), {
          headers: {
            "Content-Type": "application/json",
            "Content-Range": "0-" + (data.length - 1) + "/" + (3 - offset),
          },
        });
      },
    },
  });
  expect((await listToday(client, "staff", midnight)).map((item) => item.id)).toEqual(["0", "1", "2"]);
  expect(requests.at(-1)!.searchParams.get("or")).toContain("id.gt.1");
  expect(requests[0].searchParams.get("order")).toBe("due_at.asc,id.asc");
  for (const request of requests) expect(request.searchParams.get("deleted_at")).toBe("is.null");
  const completed = requests.find((request) => request.searchParams.has("closed_by_event"))!;
  expect(completed.searchParams.get("closed_by_event")).toBe("eq.false");
  expect(completed.searchParams.getAll("completed_at")).toEqual([
    "gte.2026-12-17T18:30:00.000Z",
    "lt.2026-12-18T18:30:00.000Z",
  ]);
  expect(requests[0].searchParams.get("due_at")).toBe("lt.2026-12-18T18:30:00.000Z");
});

it.each(["reminder", "visit"])("completes the %s context at one revision after a short page", async (kind) => {
  const first = { name: "Wedding", event_date: "2027-02-14", event_month: null, start_time: null };
  const next = { name: "Reception", event_date: null, event_month: "2027-02", start_time: null };
  let continuations = 0;
  const client = createClient("http://127.0.0.1:1", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const { pathname, searchParams } = new URL(String(input));
        if (pathname.endsWith("/crm_events")) {
          continuations++;
          expect(searchParams.get("id")).toBe("eq.event");
          expect(searchParams.get("revision")).toBe("eq.7");
          expect(searchParams.get("functions.offset")).toBe("1");
          expect(searchParams.get("functions.order")).toBe("position.asc");
          return Response.json([{ functions: [next] }]);
        }
        expect(searchParams.get("select")).toContain("function_total:crm_functions(count)");
        return Response.json(["one", "two"].map((id) => ({
          id, event_id: "event",
          event: { revision: 7, contacts: [], functions: [first], function_total: [{ count: 2 }] },
        })));
      },
    },
  });
  const read = kind === "visit" ? listOwnerAppointments : listReminders;
  const rows = await read(client, "staff", midnight);
  expect(continuations).toBe(1);
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row.event.functions).toEqual([first, next]);
    expect(row.event).not.toHaveProperty("function_total");
  }
});
