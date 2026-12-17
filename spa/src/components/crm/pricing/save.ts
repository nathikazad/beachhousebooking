import type { SupabaseClient } from "@supabase/supabase-js";
import { sameTerms } from "../../../utils/lib/crm/quoteHistory";
import type { Pricing } from "../../../utils/lib/crm/pricing";
import { getEvent } from "../../../utils/lib/crm/reads";

export type PricingEdit = Pick<Pricing, "quote" | "budget_paise" | "next_promise"> & {
  eventId: string;
  confirm_quote?: boolean;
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
  const { eventId, revision, budget_paise, next_promise } = edit;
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
      next_promise,
      quote: edit.quote,
      confirm_quote: edit.confirm_quote,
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
      current.next_promise === next_promise &&
      sameTerms(current.quote, edit.quote)
    )
      return { kind: "saved" };
    return { kind: "conflict", current };
  }
  return { kind: "uncertain" };
}
