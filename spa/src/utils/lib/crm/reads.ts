import type { SupabaseClient } from "@supabase/supabase-js";
import type { CrmRows } from "./database.types";
import { normalizePhone } from "./contracts";

type Staff = CrmRows["crm_staff"];
export async function getCurrentStaff(client: SupabaseClient): Promise<Staff | null> {
  const { data, error } = await client.rpc("crm_current_staff").maybeSingle<Staff>();
  if (error) throw error;
  return data;
}

// RLS may end a paged read early instead of returning a permission error.
export async function assertCurrentStaff(client: SupabaseClient, staffId: string) {
  if ((await getCurrentStaff(client))?.id !== staffId)
    throw Object.assign(new Error("Staff access changed"), { code: "42501" });
}

export async function findSubmission(client: SupabaseClient, requestId: string): Promise<string | null> {
  const { data, error } = await client.rpc("crm_find_submission", { submission: requestId });
  if (error) throw error;
  return data;
}

export async function listActiveStaff(client: SupabaseClient): Promise<Staff[]> {
  const staff: Staff[] = [];
  for (;;) {
    // The server may cap a page below the requested size. Advance by the
    // actual rows returned, with a stable tie-breaker for duplicate names.
    const { data, count, error } = await client
      .from("crm_staff")
      .select("*", { count: "exact" })
      .eq("active", true)
      .order("display_name")
      .order("id")
      .range(staff.length, staff.length + 99);
    if (error) throw error;
    staff.push(...data);
    if (!data.length || (count !== null && staff.length >= count)) return staff;
  }
}

export async function findPeopleByPhone(
  client: SupabaseClient,
  phone: string,
): Promise<CrmRows["crm_people"][]> {
  const { data, error } = await client.from("crm_people").select("*").eq("phone_e164", normalizePhone(phone));
  if (error) throw error;
  return data;
}

export type EventRecord = CrmRows["crm_events"] & {
  owner: Pick<Staff, "display_name">;
  contacts: (CrmRows["crm_event_contacts"] & { person: CrmRows["crm_people"] })[];
  functions: CrmRows["crm_functions"][];
  follow_ups: (CrmRows["crm_follow_ups"] & { assignee: Pick<Staff, "display_name"> })[];
  history: CrmRows["crm_event_history"][];
};

export async function getEvent(client: SupabaseClient, id: string, signal?: AbortSignal) {
  const query = client
    .from("crm_events")
    .select(
      `
    *, owner:crm_staff!owner_staff_id(display_name), contacts:crm_event_contacts(*,person:crm_people(*)), functions:crm_functions(*),
    follow_ups:crm_follow_ups(*,assignee:crm_staff!assignee_staff_id(display_name)), history:crm_event_history(*)
  `,
    )
    .eq("id", id)
    .order("is_primary", { referencedTable: "contacts", ascending: false })
    .order("id", { referencedTable: "contacts" })
    .order("position", { referencedTable: "functions" })
    .order("due_at", { referencedTable: "follow_ups" })
    .order("id", { referencedTable: "follow_ups" })
    .order("occurred_at", { referencedTable: "history" })
    .order("id", { referencedTable: "history" });
  if (signal) query.abortSignal(signal);
  const { data, error } = await query.maybeSingle<EventRecord>();
  if (error) throw error;
  return data;
}
