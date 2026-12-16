import type { SupabaseClient } from "@supabase/supabase-js";
import type { Pricing } from "../../../utils/lib/crm/pricing";
import { getEvent } from "../../../utils/lib/crm/reads";

export type PricingEdit = Pricing & { eventId: string; revision: number };
type Outcome =
  | { kind: "saved" | "denied" | "invalid" | "uncertain" }
  | { kind: "conflict"; current: Pricing & { revision: number } };

export async function savePricing(
  client: SupabaseClient,
  subject: string,
  edit: PricingEdit,
): Promise<Outcome> {
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  if (error || !session || session.user.id !== subject) return { kind: "denied" };
  const response = await fetch("/api/crm/events/pricing", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
    body: JSON.stringify(edit),
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401 || response.status === 403) return { kind: "denied" };
  const body = await response.json();
  if (response.ok && Number.isInteger(body?.revision)) return { kind: "saved" };
  if (response.status === 400 && body?.kind === "invalid") return { kind: "invalid" };
  if (response.status === 409 && body?.kind === "stale") {
    const current = await getEvent(client, edit.eventId);
    if (!current) return { kind: "denied" };
    // An earlier response may have been lost after commit.
    if (
      current.budget_paise === edit.budget_paise &&
      current.estimate_paise === edit.estimate_paise &&
      current.next_promise === edit.next_promise &&
      current.notes === edit.notes
    )
      return { kind: "saved" };
    return { kind: "conflict", current };
  }
  return { kind: "uncertain" };
}
