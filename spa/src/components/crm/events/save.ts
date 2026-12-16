import type { SupabaseClient } from "@supabase/supabase-js";
import type { SectionEdit } from "../../../utils/lib/crm/contracts";

export async function saveSection(client: SupabaseClient, userId: string, edit: SectionEdit) {
  const {
    data: { session },
  } = await client.auth.getSession();
  if (!session || session.user.id !== userId) return "denied";
  const response = await fetch("/api/crm/event-edit", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
    body: JSON.stringify(edit),
  });
  if (response.status === 401 || response.status === 403) return "denied";
  if (response.status === 409) return "stale";
  if (response.status === 400) return "invalid";
  if (!response.ok || (await response.json()).revision !== edit.revision + 1) return "failed";
  return "saved";
}
