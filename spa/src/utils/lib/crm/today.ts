import type { SupabaseClient } from "@supabase/supabase-js";
import moment from "moment-timezone";
import { getCurrentStaff } from "./reads";
import type { CrmRows } from "./database.types";

export const india = (instant: Date | string) => moment.tz(instant, "Asia/Kolkata");
export const dayEnd = (now: Date) => india(now).startOf("day").add(1, "day").valueOf();

export type Reminder = Pick<CrmRows["crm_follow_ups"], "id" | "event_id" | "action" | "due_at" | "note"> & {
  recipient: { person: { full_name: string } };
  event: {
    revision: number;
    functions: Pick<CrmRows["crm_functions"], "name" | "event_date">[];
  };
};

// Keep the exact recipient association even when the event has several people
// sharing a phone. The open-stage join filters the parent reminder as well.
export async function listReminders(client: SupabaseClient, staffId: string, day: string | Date) {
  const now = typeof day === "string" ? india(day).toDate() : day;
  const rows: Reminder[] = [];
  for (;;) {
    const { data, error, count } = await client
      .from("crm_follow_ups")
      .select(
        `
      id,event_id,due_at,action,note,
      recipient:crm_event_contacts(person:crm_people(full_name)),
      event:crm_events!inner(revision,functions:crm_functions(name,event_date))
    `,
        { count: "exact" },
      )
      .eq("assignee_staff_id", staffId)
      .is("completed_at", null)
      .in("event.stage", ["new_inquiry", "quote_sent"])
      .lt("due_at", new Date(dayEnd(now)).toISOString())
      .order("due_at")
      .order("id")
      .order("position", { referencedTable: "event.functions" })
      .range(rows.length, rows.length + 499)
      .returns<Reminder[]>();
    if (error) throw error;
    if (count !== null && !data.length && count > rows.length) throw new Error("Incomplete Today list");
    rows.push(...data);
    if (count === null ? data.length < 500 : rows.length >= count) return rows;
  }
}

export async function listToday(client: SupabaseClient, staffId: string, now: Date) {
  const rows = await listReminders(client, staffId, now);
  if (!rows.length && (await getCurrentStaff(client))?.id !== staffId) {
    throw Object.assign(new Error("Check CRM access"), { code: "42501" });
  }
  return rows;
}

// Input is in query order. Wake just after a due instant or at midnight,
// whichever comes first. A reminder due exactly now is still on time.
export function groupToday(items: Reminder[], now: Date) {
  const overdue: Reminder[] = [];
  const today: Reminder[] = [];
  const end = dayEnd(now);
  let wakeAt = end;
  for (const item of items) {
    const due = Date.parse(item.due_at);
    if (due < now.getTime()) overdue.push(item);
    else if (due < end) {
      today.push(item);
      wakeAt = Math.min(wakeAt, due + 1);
    }
  }
  return { overdue, today, wakeAt };
}

export function groupReminders(items: Reminder[], today: string | Date) {
  const groups = groupToday(items, typeof today === "string" ? india(today).toDate() : today);
  return sections(groups);
}

export function sections(groups: ReturnType<typeof groupToday>) {
  return {
    Overdue: groups.overdue,
    "Follow up today": groups.today.filter((item) => item.action !== "visit"),
    "Site visit": groups.today.filter((item) => item.action === "visit"),
  };
}
