import type { SupabaseClient } from "@supabase/supabase-js";
import moment from "moment-timezone";
import { OPEN_STAGES } from "./contracts";
import { completeFunctions, getCurrentStaff, type FunctionPage } from "./reads";
import type { CrmRows } from "./database.types";

export const india = (instant: Date | string) => moment.tz(instant, "Asia/Kolkata");
export const dayEnd = (now: Date) => india(now).startOf("day").add(1, "day").valueOf();

// Only reminders use the assignee and include overdue days. Scheduled visits follow the event owner.
export function belongsOnToday(
  reminder: { assignee_staff_id: string; due_at: string; completed_at?: string | null } | undefined,
  staffId: string,
  now: Date,
) {
  return (
    !!reminder &&
    !reminder.completed_at &&
    reminder.assignee_staff_id === staffId &&
    Date.parse(reminder.due_at) < dayEnd(now)
  );
}

type TodayFunction = Pick<CrmRows["crm_functions"], "name" | "event_date" | "event_month" | "start_time">;
export type TodayContext = {
  contacts: { person: { full_name: string } }[];
  functions: TodayFunction[];
};
export type TodayPage = { event: TodayContext & Omit<FunctionPage<TodayFunction>, "id"> };
const functionFields = "functions:crm_functions(name,event_date,event_month,start_time)";
export const todayEventFields = `event:crm_events!inner(revision,contacts:crm_event_contacts(person:crm_people(full_name)),
  ${functionFields},function_total:crm_functions(count))`;

// Several rows can refer to one inquiry. Fetch a truncated function list
// only once per revision on this page.
export async function completeTodayFunctions(
  client: SupabaseClient,
  staffId: string,
  rows: (TodayPage & { event_id: string })[],
) {
  const complete = new Map<string, TodayFunction[]>();
  for (const { event_id, event } of rows) {
    if (event.functions.length >= event.function_total[0].count) continue;
    const key = event_id + ":" + event.revision;
    const known = complete.get(key);
    if (known) event.functions = known;
    else {
      await completeFunctions(client, { id: event_id, ...event }, functionFields, { staffId });
      complete.set(key, event.functions);
    }
  }
}

export type Reminder = Pick<
  CrmRows["crm_follow_ups"],
  "id" | "event_id" | "task" | "due_at" | "completed_at" | "recipient_contact_id"
> & {
  recipient: { person: { full_name: string } } | null;
  event: TodayContext & { revision: number };
};

// The live FK is cleared by completion so a contact can later be unlinked.
// Read only the recipient captured at completion for old structured work.
async function restoreRecipients(client: SupabaseClient, rows: Reminder[]) {
  const legacy = rows.filter((row) => row.recipient_contact_id);
  for (let i = 0; i < legacy.length; i += 40) {
    const batch = legacy.slice(i, i + 40);
    const { data, error } = await client
      .from("crm_event_history")
      .select("work:details->>follow_up_id,name:details->work->>recipient_name")
      .eq("kind", "follow_up_completed")
      .in(
        "details->>follow_up_id",
        batch.map((row) => row.id),
      )
      .returns<{ work: string; name: string | null }[]>();
    if (error) throw error;
    for (const row of batch) {
      const name = data.find((h) => h.work === row.id)?.name;
      if (name) row.recipient = { person: { full_name: name } };
    }
  }
}

// Keep the exact recipient association even when the event has several people
// sharing a phone. The open-stage join filters the parent reminder as well.
export async function listReminders(client: SupabaseClient, staffId: string, now: Date, completed = false) {
  const rows = new Map<string, Reminder>();
  let cursor: Reminder | undefined;
  for (;;) {
    const query = client
      .from("crm_follow_ups")
      .select(
        `
      id,event_id,due_at,task,completed_at,recipient_contact_id,
      recipient:crm_event_contacts(person:crm_people(full_name)),
      ${todayEventFields}
    `,
        { count: "exact" },
      )
      .eq("assignee_staff_id", staffId)
      .is("deleted_at", null)
      .eq("event.contacts.is_primary", true)
      .order("due_at")
      .order("id")
      .order("position", { referencedTable: "event.functions" })
      .limit(500);
    const end = new Date(dayEnd(now)).toISOString();
    if (completed) {
      query
        .eq("closed_by_event", false)
        .gte("completed_at", india(now).startOf("day").toISOString())
        .lt("completed_at", end);
    } else query.is("completed_at", null).in("event.stage", OPEN_STAGES).lt("due_at", end);
    // Page by the stable (time, UUID) pair. Finishing a task on an earlier
    // page must not move the first unseen item behind an offset.
    if (cursor) query.or(`due_at.gt.${cursor.due_at},and(due_at.eq.${cursor.due_at},id.gt.${cursor.id})`);
    const { data, error, count } = await query.returns<(Reminder & TodayPage)[]>();
    if (error) throw error;
    if (count && !data.length) throw new Error("Incomplete Today list");
    if (completed) await restoreRecipients(client, data);
    await completeTodayFunctions(client, staffId, data);
    for (const { event: { function_total: _total, ...event }, ...row } of data) rows.set(row.id, { ...row, event });
    if (count === null ? data.length < 500 : data.length >= count) return Array.from(rows.values());
    cursor = data[data.length - 1];
  }
}

export async function listToday(client: SupabaseClient, staffId: string, now: Date) {
  const [open, completed] = await Promise.all([
    listReminders(client, staffId, now),
    listReminders(client, staffId, now, true),
  ]);
  // A completion can commit between the two reads.
  const rows = Array.from(new Map([...open, ...completed].map((row) => [row.id, row])).values());
  if (!rows.length && (await getCurrentStaff(client))?.id !== staffId) {
    throw Object.assign(new Error("Check CRM access"), { code: "42501" });
  }
  return rows;
}

// Input is in query order. Wake just after a due instant or at midnight,
// whichever comes first. A reminder due exactly now is still on time.
export function groupToday<T extends { due_at: string } | { scheduled_at: string }>(items: T[], now: Date) {
  const overdue: T[] = [];
  const today: T[] = [];
  const end = dayEnd(now);
  let wakeAt = end;
  for (const item of items) {
    const due = Date.parse("scheduled_at" in item ? item.scheduled_at : item.due_at);
    if (due < now.getTime()) overdue.push(item);
    else if (due < end) {
      today.push(item);
      wakeAt = Math.min(wakeAt, due + 1);
    }
  }
  return { overdue, today, wakeAt };
}
