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
  recheck: () => void;
  onDismiss: () => void;
  onChanged: (committed: boolean) => void;
  onDirty: (dirty: boolean) => void;
  onPending: (pending: boolean) => void;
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
  const initial = pricingDraft(original);
  const [draft, setDraft] = useState(initial);
  const dirty = draft.budget !== initial.budget;
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const [conflict, setConflict] = useState<RecordPricing>();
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
  const base = conflict ?? original;
  const disabled = !!budgetError(draft) || (!!conflict && !confirmed);

  function cancel() {
    if (saving.current) return;
    if (refreshOnCancel.current) onChanged(false);
    else onDismiss();
  }

  async function save() {
    if (saving.current || disabled) return;
    const answers = pricingAnswers(draft);
    if (!conflict && answers.budget_paise === original.budget_paise) return cancel();
    const controller = new AbortController();
    saving.current = controller;
    onPending(true);
    setPending(true);
    setError("");
    const timer = setTimeout(() => controller.abort(), 30000);
    const uncertain = "Couldn’t confirm the save. Your edits are here. Try again to check.";
    try {
      const result = await savePricing(
        client,
        subject,
        {
          eventId: original.id,
          revision: base.revision,
          ...answers,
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
          setConflict(result.current);
          setConfirmed(false);
          return;
        }
        case "denied":
          setError("Check your staff access before trying again.");
          recheck();
          return;
        case "invalid":
          setError("Check the budget and try again.");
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
    <BottomSheet open title="Customer budget" onDismiss={cancel} pending={pending}>
      <PricingFields
        value={draft}
        onChange={(next) => {
          setConfirmed(false);
          setDraft(next);
        }}
        disabled={pending}
      />
      {conflict && (
        <>
          <p role="alert">
            This event changed. Check the saved budget before replacing it.
          </p>
          <PricingSummary title="Currently saved" value={conflict} />
        </>
      )}
      {conflict && (
        <CheckboxTile
          label="I’ve reviewed the saved budget"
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
    </BottomSheet>
  );
}
