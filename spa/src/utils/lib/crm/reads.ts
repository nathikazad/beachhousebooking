import type { SupabaseClient } from "@supabase/supabase-js";
import type { CrmRows } from "./database.types";
import { normalizePhone } from "./contracts";

type Staff = CrmRows["crm_staff"];
export async function getCurrentStaff(client: SupabaseClient): Promise<Staff | null> {
  const { data: id, error } = await client.rpc("crm_current_staff_id");
  if (error) throw error;
  if (!id) return null;
  const result = await client
    .from("crm_staff")
    .select("*")
    .eq("id", id)
    .eq("active", true)
    .maybeSingle<Staff>();
  if (result.error) throw result.error;
  return result.data;
}

export async function listActiveStaff(client: SupabaseClient): Promise<Staff[]> {
  const { data, error } = await client.from("crm_staff").select("*").eq("active", true).order("display_name");
  if (error) throw error;
  return data;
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
  contacts: (CrmRows["crm_event_contacts"] & { person: CrmRows["crm_people"] })[];
  functions: CrmRows["crm_functions"][];
  follow_ups: CrmRows["crm_follow_ups"][];
  history: CrmRows["crm_event_history"][];
};

export async function getEvent(client: SupabaseClient, id: string) {
  const { data, error } = await client
    .from("crm_events")
    .select(
      `
    *, contacts:crm_event_contacts(*,person:crm_people(*)), functions:crm_functions(*),
    follow_ups:crm_follow_ups(*), history:crm_event_history(*)
  `,
    )
    .eq("id", id)
    .order("position", { referencedTable: "functions" })
    .order("due_at", { referencedTable: "follow_ups" })
    .order("occurred_at", { referencedTable: "history" })
    .maybeSingle<EventRecord>();
  if (error) throw error;
  return data;
}
