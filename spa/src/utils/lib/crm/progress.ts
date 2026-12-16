import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProgressCommand } from "./contracts";
import type { CrmRows } from "./database.types";
import { repLabels } from "./labels";
import { getCurrentStaff } from "./reads";

type Staff = CrmRows["crm_staff"];

// Use a paged read only when history is needed. An embed on ordinary
// details reads downloads private text and can silently truncate the stream.
export async function readHistory(client: SupabaseClient, eventId: string, signal?: AbortSignal) {
  const history: CrmRows["crm_event_history"][] = [];
  for (;;) {
    signal?.throwIfAborted();
    const query = client
      .from("crm_event_history")
      .select("*", { count: "exact" })
      .eq("event_id", eventId)
      .order("occurred_at")
      .order("id")
      .range(history.length, history.length + 249);
    if (signal) query.abortSignal(signal);
    const { data, count, error } = await query;
    if (error) throw error;
    history.push(...data);
    if (!data.length || (count !== null && history.length >= count)) break;
  }
  return history;
}

async function recentHistory(client: SupabaseClient, eventId: string, signal?: AbortSignal) {
  const query = client
    .from("crm_event_history")
    .select("*,event:crm_events!inner(revision)")
    .eq("event_id", eventId)
    .order("occurred_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(3);
  if (signal) query.abortSignal(signal);
  type Recent = CrmRows["crm_event_history"] & { event: { revision: number } };
  const { data: rows, error } = await query.returns<Recent[]>();
  if (error) throw error;
  return {
    revision: rows[0]?.event.revision,
    history: rows.reverse().map(({ event: _event, ...row }) => row),
  };
}

// Another staff member can append without changing the edit revision.
export async function readProgress(
  client: SupabaseClient,
  eventId: string,
  staffId: string,
  signal?: AbortSignal,
  scope: "all" | "recent" = "all",
) {
  const result =
    scope === "recent"
      ? await recentHistory(client, eventId, signal)
      : { history: await readHistory(client, eventId, signal) };
  // Include inactive colleagues. Their entries still belong to them.
  const team: Pick<Staff, "id" | "display_name">[] = [];
  for (let offset = 0; ; ) {
    signal?.throwIfAborted();
    const query = client
      .from("crm_staff")
      .select("id, display_name", { count: "exact" })
      .order("id")
      .range(offset, offset + 99);
    if (signal) query.abortSignal(signal);
    const { data, count, error } = await query;
    if (error) throw error;
    team.push(...data);
    offset += data.length;
    if (!data.length || (count !== null && offset >= count)) break;
  }
  signal?.throwIfAborted();
  if ((await getCurrentStaff(client))?.id !== staffId)
    throw Object.assign(new Error("Staff access changed"), { code: "42501" });
  const label = repLabels(team);
  return { ...result, names: new Map(team.map(({ id }) => [id, label(id)])) };
}

export async function sendProgress(client: SupabaseClient, staff: Staff, command: ProgressCommand) {
  try {
    const {
      data: { session },
      error,
    } = await client.auth.getSession();
    if (error || !session || session.user.id !== staff.auth_user_id) return "denied";
    const response = await fetch("/api/crm/progress", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + session.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(30000),
    });
    if (response.status === 401 || response.status === 403) return "denied";
    const result = await response.json();
    if (response.ok && typeof result?.id === "string") return "saved";
    if (response.status === 409 && result?.kind === "changed_retry") return "changed";
    if (response.status === 409 && result?.kind === "stale") return "stale";
    if (response.status === 400 && result?.kind === "invalid") return "invalid";
  } catch {
    // A lost response or a non-JSON gateway failure cannot prove a rollback.
  }
  return "uncertain";
}
