import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateEvent, SaveResult } from "../../../utils/lib/crm/contracts";
import {
  matchContacts,
  type MatchContact,
  type Matches,
  type MatchDecision,
} from "../../../utils/lib/crm/matching";
import { findSubmission } from "../../../utils/lib/crm/reads";
import type { Staff } from "./FollowUpForm";

export type InquiryCommand = CreateEvent & { match?: MatchDecision };

type Outcome =
  | { kind: "saved"; result: SaveResult }
  | { kind: "changed"; id: string }
  | { kind: "denied" | "invalid" | "too_large" | "stale" | "uncertain" };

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
  const result = await request(client, staff, "matches", matchContacts(contacts));
  if (!result) return;
  const { response, body } = result;
  if (
    !response.ok ||
    typeof body?.snapshot !== "string" ||
    !Array.isArray(body.people) ||
    !Array.isArray(body.events)
  ) {
    throw Error("Match check failed");
  }
  return body;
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
  if (response.ok && typeof body?.event_id === "string") return { kind: "saved", result: body };
  if (response.status === 400 && body?.kind === "invalid") return { kind: "invalid" };
  if (response.status === 409 && body?.kind === "changed_retry") {
    const id =
      typeof body.event_id === "string" ? body.event_id : await findSubmission(client, event.request_id);
    if (id) return { kind: "changed", id };
  }
  return { kind: "uncertain" };
}
