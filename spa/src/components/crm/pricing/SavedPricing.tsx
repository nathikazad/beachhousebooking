import { sameTerms } from "../../../utils/lib/crm/quoteHistory";
import { useRepeatGuard } from "../intake/useRepeatGuard";
import React, { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { budgetError, pricingAnswers, pricingDraft, type Pricing } from "../../../utils/lib/crm/pricing";
import { BottomSheet, Button, CheckboxTile } from "../ui";
import { PricingFields, PricingSummary } from "./PricingFields";
import { savePricing } from "./save";

type RecordPricing = Pricing & { revision: number };
type Props = {
  event: RecordPricing & { id: string };
  client: SupabaseClient;
  subject: string;
  openQuote?: boolean;
  recheck: () => void;
  onDismiss: () => void;
  onChanged: (committed: boolean) => void;
  onDirty: (dirty: boolean) => void;
  onPending: (pending: boolean) => void;
};

type Conflict = {
  current: RecordPricing;
  edited: { budget: boolean; quote: boolean; promise: boolean };
};

export function SavedPricing({
  event,
  openQuote,
  client,
  subject,
  recheck,
  onDismiss,
  onChanged,
  onPending,
  onDirty,
}: Props) {
  // Only a conflict the rep has reviewed can advance the draft's revision.
  const [original] = useState(event);
  const [initial] = useState(() => pricingDraft(original));
  const [draft, setDraft] = useState(initial);
  const dirty =
    !sameTerms(draft.quote, initial.quote) ||
    draft.budget !== initial.budget ||
    draft.next_promise !== initial.next_promise;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const [conflict, setConflict] = useState<Conflict>();
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef<AbortController | null>(null);
  const refreshOnCancel = useRef(false);
  useEffect(() => {
    return () => {
      saving.current?.abort();
      saving.current = null;
    };
  }, []);
  const body = useRef<HTMLDivElement>(null);
  const guardTap = useRepeatGuard(body);
  const base = conflict?.current ?? original;
  const resolvingQuote = !!(base.quote_needs_review && draft.quote);
  const needsConfirmation = !!conflict || resolvingQuote;
  const disabled = !!budgetError(draft) || (needsConfirmation && !confirmed);

  function cancel() {
    if (saving.current) return;
    if (refreshOnCancel.current) onChanged(false);
    else onDismiss();
  }

  async function save() {
    if (saving.current || disabled) return;
    const controller = new AbortController();
    saving.current = controller;
    onPending(true);
    setPending(true);
    setError("");
    const timer = setTimeout(() => controller.abort(), 30000);
    const uncertain = "Couldn’t confirm the save. Your edits are here. Try again to check.";
    try {
      const answers = pricingAnswers(draft);
      const result = await savePricing(
        client,
        subject,
        {
          eventId: original.id,
          revision: base.revision,
          ...answers,
          confirm_quote: resolvingQuote ? confirmed : undefined,
        },
        controller.signal,
      );
      if (!saving.current) return;
      switch (result.kind) {
        case "saved":
          onChanged(true);
          return;
        case "conflict": {
          refreshOnCancel.current = true;
          // Keep edits even if an intermediate revision happened to match them.
          // Untouched fields follow the latest saved values on every conflict.
          const previous = pricingAnswers(pricingDraft(base));
          const edited = {
            budget: conflict?.edited.budget || answers.budget_paise !== previous.budget_paise,
            quote: conflict?.edited.quote || !sameTerms(answers.quote, previous.quote),
            promise: conflict?.edited.promise || answers.next_promise !== previous.next_promise,
          };
          const latest = pricingDraft(result.current);
          setDraft({
            ...latest,
            budget: edited.budget ? draft.budget : latest.budget,
            quote: edited.quote ? draft.quote : latest.quote,
            next_promise: edited.promise ? draft.next_promise : latest.next_promise,
          });
          setConflict({ current: result.current, edited });
          setConfirmed(false);
          return;
        }
        case "denied":
          setError("Check your staff access before trying again.");
          recheck();
          return;
        case "invalid":
          setError("Check the amounts and try again.");
          return;
        case "too_large":
          setError("Shorten your promise or quote details and try again.");
          return;
        case "uncertain":
          refreshOnCancel.current = true;
          setError(uncertain);
      }
    } catch {
      refreshOnCancel.current = true;
      if (saving.current) setError(uncertain);
    } finally {
      clearTimeout(timer);
      if (saving.current) {
        saving.current = null;
        onPending(false);
        setPending(false);
      }
    }
  }

  return (
    <BottomSheet open title="Budget and quote" onDismiss={cancel} pending={pending}>
      <div ref={body} style={{ display: "contents" }}>
        {base.quote_needs_review && !conflict && (
          <PricingSummary title="Quote needs review" value={base} showNotes={false} />
        )}
        <PricingFields
          value={draft}
          savedQuote={base.quote}
          openQuote={openQuote}
          guardTap={guardTap}
          onChange={(next) => {
            setConfirmed(false);
            setDraft(next);
          }}
          disabled={pending}
          showNotes={false}
        />
        {conflict && (
          <>
            <p role="alert">
              This event changed. Compare your edits above with the saved details before replacing them.
            </p>
            <PricingSummary title="Currently saved" value={conflict.current} showNotes={false} />
          </>
        )}
        {needsConfirmation && (
          <CheckboxTile
            label={
              resolvingQuote ? "I’ve confirmed the event quote" : "I’ve reviewed the saved pricing"
            }
            checked={confirmed}
            disabled={pending}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
        )}
        {error && <p role="alert">{error}</p>}
        <Button disabled={disabled} pending={pending} onClick={save}>
          {conflict ? "Replace with my edits" : "Done"}
        </Button>
        <Button tone="secondary" disabled={pending} onClick={cancel}>
          Cancel
        </Button>
      </div>
    </BottomSheet>
  );
}
