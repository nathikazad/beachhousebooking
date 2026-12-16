import {
  estimateBase,
  matchesQuotes,
  quoteEdits,
  reconcileQuotes,
  type QuoteEdits,
} from "../../../utils/lib/crm/quoteHistory";
import { currentOption, putOption } from "../../../utils/lib/crm/quotes";
import React, { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  formatRupees,
  pricingAnswers,
  pricingDraft,
  pricingErrors,
  type Pricing,
} from "../../../utils/lib/crm/pricing";
import { BottomSheet, Button, CheckboxTile } from "../ui";
import { PricingFields, PricingSummary } from "./PricingFields";
import { savePricing } from "./save";

type RecordPricing = Pricing & { revision: number };
type Props = {
  event: RecordPricing & { id: string };
  client: SupabaseClient;
  subject: string;
  recheck: () => void;
  onDismiss: () => void;
  onChanged: (committed: boolean) => void;
  onDirty: (dirty: boolean) => void;
  onPending: (pending: boolean) => void;
};

type Conflict = {
  current: RecordPricing;
  quoteChanges: QuoteEdits;
  proposal?: number | null;
  edited: { budget: boolean; estimate: boolean; promise: boolean };
};

export function SavedPricing({
  event,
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
    !matchesQuotes(draft.quotes, initial.quotes) ||
    draft.budget !== initial.budget ||
    (!draft.quotes && draft.estimate !== initial.estimate) ||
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
  const errors = pricingErrors(draft);
  const resolving = conflict?.proposal !== undefined;
  const disabled = !!(errors.budget || errors.estimate || resolving || (conflict && !confirmed));

  function resolveAmount(useProposal: boolean) {
    if (!conflict || !draft.quotes) return;
    if (useProposal && conflict.proposal != null) {
      const current = currentOption(draft.quotes);
      setDraft({
        ...draft,
        quotes: putOption(draft.quotes, {
          ...current,
          amount_paise: conflict.proposal,
          revision_note: null,
        }),
      });
    }
    setConflict({ ...conflict, proposal: undefined });
  }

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
      const base = conflict?.current ?? original;
      const answers = pricingAnswers(draft);
      const result = await savePricing(
        client,
        subject,
        {
          eventId: original.id,
          revision: base.revision,
          ...answers,
          estimate_option_id:
            base.estimate_paise !== null && !base.quotes ? draft.estimateOptionId : undefined,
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
            estimate: conflict?.edited.estimate || answers.estimate_paise !== previous.estimate_paise,
            promise: conflict?.edited.promise || answers.next_promise !== previous.next_promise,
          };
          const latest = pricingDraft(result.current);
          const originalEstimate = estimateBase(previous.estimate_paise, draft.estimateOptionId);
          const prior = previous.quotes ?? originalEstimate;
          const quoteChanges = quoteEdits(prior, draft.quotes, conflict?.quoteChanges);
          const quotes = reconcileQuotes(prior, draft.quotes, latest.quotes, quoteChanges);
          const proposal =
            !draft.quotes &&
            latest.quotes &&
            edited.estimate &&
            answers.estimate_paise !== result.current.estimate_paise
              ? answers.estimate_paise
              : undefined;
          setDraft({
            ...latest,
            budget: edited.budget ? draft.budget : latest.budget,
            quotes,
            estimateOptionId: latest.quotes ? undefined : draft.estimateOptionId,
            estimate: edited.estimate ? draft.estimate : latest.estimate,
            next_promise: edited.promise ? draft.next_promise : latest.next_promise,
          });
          setConflict({
            current: result.current,
            edited,
            quoteChanges,
            proposal,
          });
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
      {conflict && resolving && draft.quotes && (
        <>
          <p role="alert">
            A colleague added a package.{" "}
            {conflict.proposal === null
              ? "You cleared the estimate. A package needs a quoted amount."
              : "Your estimate was " + formatRupees(conflict.proposal!) + "."}{" "}
            The saved offer is {currentOption(draft.quotes).name} at{" "}
            {formatRupees(currentOption(draft.quotes).amount_paise)}.
          </p>
          {conflict.proposal != null && (
            <Button onClick={() => resolveAmount(true)}>
              Apply {formatRupees(conflict.proposal)} to this package
            </Button>
          )}
          <Button tone="secondary" onClick={() => resolveAmount(false)}>
            Keep saved offer
          </Button>
        </>
      )}
      <PricingFields
        value={draft}
        savedQuotes={(conflict?.current ?? original).quotes}
        onChange={setDraft}
        disabled={pending || resolving}
        showNotes={false}
      />
      {conflict && (
        <>
          <p role="alert">
            This event changed. Compare your edits above with the saved details before replacing them.
          </p>
          <PricingSummary title="Currently saved" value={conflict.current} showNotes={false} />
          <CheckboxTile
            label="I’ve reviewed the saved pricing"
            checked={confirmed}
            disabled={pending || resolving}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <Button disabled={disabled} pending={pending} onClick={save}>
        {conflict ? "Replace with my edits" : "Done"}
      </Button>
      <Button tone="secondary" disabled={pending} onClick={cancel}>
        Cancel
      </Button>
    </BottomSheet>
  );
}
