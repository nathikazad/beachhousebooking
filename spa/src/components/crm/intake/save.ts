import type { SupabaseClient } from "@supabase/supabase-js";
import type { InquiryCommand } from "../../../utils/lib/crm/intake";
import type { SaveResult } from "../../../utils/lib/crm/contracts";
import { matchContacts, type MatchContact, type Matches } from "../../../utils/lib/crm/matching";
import { findSubmission } from "../../../utils/lib/crm/reads";
import { parseMatches } from "./parseMatches";
import type { Staff } from "../follow-ups/model";

type Outcome =
  | { kind: "saved"; result: SaveResult }
  | { kind: "changed"; id: string }
  | { kind: "denied" | "invalid" | "photos_unavailable" | "too_large" | "stale" | "uncertain" };

async function request(client: SupabaseClient, staff: Staff, path: "matches" | "events", payload: unknown) {
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  if (error || !session || session.user.id !== staff.auth_user_id) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch("/api/crm/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
      body: JSON.stringify(payload),
      signal: controller.signal,
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) return;
    const body = response.status === 413 ? null : await response.json();
    return { response, body };
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupMatches(
  client: SupabaseClient,
  staff: Staff,
  contacts: MatchContact[],
): Promise<Matches | undefined> {
  const normalized = matchContacts(contacts);
  const result = await request(client, staff, "matches", normalized);
  if (!result) return;
  if (!result.response.ok) throw Error("Match check failed");
  return parseMatches(result.body, normalized);
}

export async function submitEvent(
  client: SupabaseClient,
  staff: Staff,
  event: InquiryCommand,
): Promise<Outcome> {
  const result = await request(client, staff, "events", event);
  if (!result) return { kind: "denied" };
  const { response, body } = result;
  if (response.status === 413) return { kind: "too_large" };
  if (response.status === 409 && body?.kind === "stale") return { kind: "stale" };
  if (response.ok && typeof body?.event_id === "string" && typeof body.replayed === "boolean") return { kind: "saved", result: body };
  if (response.status === 400 && body?.kind === "invalid")
    return { kind: body.path === "photos.draft" ? "photos_unavailable" : "invalid" };
  if (response.status === 409 && body?.kind === "changed_retry") {
    const id =
      typeof body.event_id === "string" ? body.event_id : await findSubmission(client, event.request_id);
    if (id) return { kind: "changed", id };
  }
  return { kind: "uncertain" };
}
