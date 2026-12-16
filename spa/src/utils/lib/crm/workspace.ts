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
type FunctionSummary = { name: string; event_date: string | null };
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

export async function listEvents(client: SupabaseClient) {
  const { data, error } = await client
    .from("crm_events")
    .select(
      "id,stage,owner:crm_staff!owner_staff_id(display_name),contacts:crm_event_contacts(person:crm_people(full_name)),functions:crm_functions(name,event_date)",
    )
    .eq("contacts.is_primary", true)
    .order("event_date", { referencedTable: "functions", nullsFirst: false })
    .order("id")
    .returns<Summary[]>();
  if (error) throw error;
  return data.sort((a, b) =>
    (a.functions[0]?.event_date ?? "Z").localeCompare(b.functions[0]?.event_date ?? "Z"),
  );
}

export async function listReminders(client: SupabaseClient, staffId: string, today: string) {
  const tomorrow = new Date(Date.parse(today + "T00:00:00+05:30") + 86400000);
  const { data, error } = await client
    .from("crm_follow_ups")
    .select(
      "id,event_id,due_at,action,note,recipient:crm_event_contacts(person:crm_people(full_name)),event:crm_events(functions:crm_functions(name,event_date))",
    )
    .eq("assignee_staff_id", staffId)
    .is("completed_at", null)
    .lt("due_at", tomorrow.toISOString())
    .order("due_at")
    .returns<Reminder[]>();
  if (error) throw error;
  return data;
}
