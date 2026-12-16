import type { SupabaseClient } from "@supabase/supabase-js";

export function staffLabel(name: string) {
  switch (name.trim().toLowerCase()) {
    case "thejas":
    case "tejas":
      return "Tejas";
    case "yasmeen":
    case "yasmin":
      return "Yasmin";
    default:
      return name;
  }
}

const day = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const indiaDate = (date: Date) => day.format(date);

type Person = { person: { full_name: string } };
type FunctionSummary = { name: string; event_date: string | null; start_time?: string | null };
export type Summary = {
  id: string;
  stage: string;
  owner: { display_name: string };
  contacts: Person[];
  functions: FunctionSummary[];
};
export type Reminder = {
  id: string;
  event_id: string;
  due_at: string;
  action: string;
  note: string | null;
  recipient: Person;
  event: { functions: FunctionSummary[] };
};

// Fetch smaller pages than the PostgREST cap. Apply the date sort only
// once all pages have arrived, so the first wedding cannot be hidden by UUID.
const pageSize = 500;
async function allPages<T>(
  read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await read(rows.length, rows.length + pageSize - 1);
    if (error || !data) throw error ?? Error("Missing CRM page");
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

export function groupReminders(items: Reminder[], today: string) {
  const groups: Record<string, Reminder[]> = { Overdue: [], "Follow up today": [], "Site visit": [] };
  for (const item of items) {
    const past = indiaDate(new Date(item.due_at)) < today;
    groups[past ? "Overdue" : item.action === "visit" ? "Site visit" : "Follow up today"].push(item);
  }
  return groups;
}

export async function listEvents(client: SupabaseClient) {
  const data = await allPages<Summary>((from, to) =>
    client
      .from("crm_events")
      .select(
        "id,stage,owner:crm_staff!owner_staff_id(display_name),contacts:crm_event_contacts(person:crm_people(full_name)),functions:crm_functions(name,event_date,start_time)",
      )
      .eq("contacts.is_primary", true)
      .order("event_date", { referencedTable: "functions", nullsFirst: false })
      .order("position", { referencedTable: "functions" })
      .order("id")
      .range(from, to)
      .returns<Summary[]>(),
  );
  return data.sort((a, b) =>
    (a.functions[0]?.event_date ?? "Z").localeCompare(b.functions[0]?.event_date ?? "Z"),
  );
}

export async function listReminders(client: SupabaseClient, staffId: string, today: string) {
  const tomorrow = new Date(Date.parse(today + "T00:00:00+05:30") + 86400000);
  return allPages<Reminder>((from, to) =>
    client
      .from("crm_follow_ups")
      .select(
        "id,event_id,due_at,action,note,recipient:crm_event_contacts(person:crm_people(full_name)),event:crm_events(functions:crm_functions(name,event_date,start_time))",
      )
      .eq("assignee_staff_id", staffId)
      .is("completed_at", null)
      .lt("due_at", tomorrow.toISOString())
      .order("due_at")
      .order("id")
      .order("position", { referencedTable: "event.functions" })
      .range(from, to)
      .returns<Reminder[]>(),
  );
}
