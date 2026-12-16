import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateEvent, SaveResult } from "../../../utils/lib/crm/contracts";
import { findSubmission } from "../../../utils/lib/crm/reads";
import type { Staff } from "./FollowUpForm";

type Outcome =
  | { kind: "saved"; result: SaveResult }
  | { kind: "changed"; id: string }
  | { kind: "denied" | "invalid" | "uncertain" };

export async function submitEvent(
  client: SupabaseClient,
  staff: Staff,
  event: CreateEvent,
): Promise<Outcome> {
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  if (error || !session || session.user.id !== staff.auth_user_id) return { kind: "denied" };
  const response = await fetch("/api/crm/events", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401 || response.status === 403) return { kind: "denied" };
  const body = await response.json();
  if (response.ok && typeof body?.event_id === "string") return { kind: "saved", result: body };
  if (response.status === 400 && body?.kind === "invalid") return { kind: "invalid" };
  if (response.status === 409 && body?.kind === "changed_retry") {
    const id = await findSubmission(client, event.request_id);
    if (id) return { kind: "changed", id };
  }
  return { kind: "uncertain" };
}
