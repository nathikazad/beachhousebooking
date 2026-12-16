import type { SupabaseClient } from "@supabase/supabase-js";
import { matchesQuotes } from "../../../utils/lib/crm/quoteHistory";
import type { Pricing } from "../../../utils/lib/crm/pricing";
import { getEvent } from "../../../utils/lib/crm/reads";

export type PricingEdit = Omit<Pricing, "notes" | "packages"> & {
  eventId: string;
  estimate_option_id?: string;
  revision: number;
};
type Outcome =
  | { kind: "saved" | "denied" | "invalid" | "too_large" | "uncertain" }
  | { kind: "conflict"; current: Pricing & { revision: number } };

export async function savePricing(
  client: SupabaseClient,
  subject: string,
  edit: PricingEdit,
  signal: AbortSignal,
): Promise<Outcome> {
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  if (error || !session || session.user.id !== subject) return { kind: "denied" };
  // Intake also collects notes. Only the notes editor can change them on a saved event.
  const { eventId, revision, budget_paise, estimate_paise, next_promise } = edit;
  const response = await fetch("/api/crm/events/pricing", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + session.access_token,
    },
    body: JSON.stringify({
      eventId,
      revision,
      budget_paise,
      estimate_paise,
      next_promise,
      quotes: edit.quotes,
      estimate_option_id: edit.estimate_option_id,
    }),
    signal,
  });
  if (response.status === 401 || response.status === 403) return { kind: "denied" };
  if (response.status === 413) return { kind: "too_large" };
  const body = await response.json();
  if (response.ok && Number.isInteger(body?.revision)) return { kind: "saved" };
  if (response.status === 400 && body?.kind === "invalid") return { kind: "invalid" };
  if (response.status === 409 && body?.kind === "stale") {
    const current = await getEvent(client, eventId, signal);
    if (!current) return { kind: "denied" };
    // An earlier response may have been lost after commit.
    if (
      current.budget_paise === budget_paise &&
      current.estimate_paise === estimate_paise &&
      current.next_promise === next_promise &&
      matchesQuotes(current.quotes, edit.quotes)
    )
      return { kind: "saved" };
    return { kind: "conflict", current };
  }
  return { kind: "uncertain" };
}
