import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProgressCommand } from "./contracts";
import type { CrmRows } from "./database.types";
import { repLabels } from "./labels";
import { getCurrentStaff } from "./reads";

type Staff = CrmRows["crm_staff"];

// The record embed can be capped by PostgREST. Refresh on opening progress
// since another staff member can append without changing the edit revision.
export async function readProgress(client: SupabaseClient, eventId: string, staffId: string) {
  const history: CrmRows["crm_event_history"][] = [];
  for (;;) {
    const { data, count, error } = await client
      .from("crm_event_history")
      .select("*", { count: "exact" })
      .eq("event_id", eventId)
      .order("occurred_at")
      .order("id")
      .range(history.length, history.length + 249);
    if (error) throw error;
    history.push(...data);
    if (!data.length || (count !== null && history.length >= count)) break;
  }
  // Include inactive colleagues. Their entries still belong to them.
  const team: Pick<Staff, "id" | "display_name">[] = [];
  for (let offset = 0; ; ) {
    const { data, count, error } = await client
      .from("crm_staff")
      .select("id, display_name", { count: "exact" })
      .order("id")
      .range(offset, offset + 99);
    if (error) throw error;
    team.push(...data);
    offset += data.length;
    if (!data.length || (count !== null && offset >= count)) break;
  }
  if ((await getCurrentStaff(client))?.id !== staffId)
    throw Object.assign(new Error("Staff access changed"), { code: "42501" });
  const label = repLabels(team);
  return { history, names: new Map(team.map(({ id }) => [id, label(id)])) };
}

export async function sendProgress(client: SupabaseClient, staff: Staff, command: ProgressCommand) {
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  if (error || !session || session.user.id !== staff.auth_user_id) return "denied";
  const response = await fetch("/api/crm/progress", {
    method: "POST",
    headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401 || response.status === 403) return "denied";
  const result = await response.json();
  if (response.ok && typeof result?.id === "string") return "saved";
  if (response.status === 409 && result?.kind === "changed_retry") return "changed";
  if (response.status === 400 && result?.kind === "invalid") return "invalid";
  return "uncertain";
}
