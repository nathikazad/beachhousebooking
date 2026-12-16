import React, { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pricingAnswers, pricingDraft, pricingErrors, type Pricing } from "../../../utils/lib/crm/pricing";
import { BottomSheet, Button, TextAction } from "../ui";
import { PricingFields, PricingSummary } from "./PricingFields";
import { savePricing } from "./save";

type RecordPricing = Pricing & { revision: number };
type Props = {
  event: RecordPricing & { id: string };
  client: SupabaseClient;
  subject: string;
  recheck: () => void;
  onChanged: () => void;
};

export function SavedPricing(props: Props) {
  const [editing, setEditing] = useState<{ subject: string; id: string }>();
  return (
    <>
      <PricingSummary
        value={props.event}
        action={
          <TextAction
            aria-label="Edit budget and quote"
            onClick={() => setEditing({ subject: props.subject, id: props.event.id })}
          >
            Edit
          </TextAction>
        }
      />
      {editing?.subject === props.subject && editing.id === props.event.id && (
        <PricingEditor {...props} close={() => setEditing(undefined)} />
      )}
    </>
  );
}

function PricingEditor({ event, client, subject, recheck, onChanged, close }: Props & { close: () => void }) {
  // Pin the opening revision with the draft. A background refresh must never
  // silently authorize overwriting someone else's changes.
  const [original] = useState(event);
  const [draft, setDraft] = useState(() => pricingDraft(original));
  const [conflict, setConflict] = useState<RecordPricing>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const active = useRef(true);
  const refreshOnCancel = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const errors = pricingErrors(draft);
  const invalid = !!(errors.budget || errors.estimate);

  function cancel() {
    if (saving.current) return;
    close();
    if (refreshOnCancel.current) onChanged();
  }

  async function save() {
    if (saving.current || invalid) return;
    saving.current = true;
    setPending(true);
    setError("");
    const uncertain = "Couldn’t confirm the save. Your edits are here. Try again to check.";
    try {
      const result = await savePricing(client, subject, {
        eventId: original.id,
        revision: conflict?.revision ?? original.revision,
        ...pricingAnswers(draft),
      });
      if (!active.current) return;
      switch (result.kind) {
        case "saved":
          close();
          onChanged();
          return;
        case "conflict":
          refreshOnCancel.current = true;
          setConflict(result.current);
          return;
        case "denied":
          setError("Check your staff access before trying again.");
          recheck();
          return;
        case "invalid":
          setError("Check the amounts and try again.");
          return;
        case "uncertain":
          refreshOnCancel.current = true;
          setError(uncertain);
      }
    } catch {
      refreshOnCancel.current = true;
      if (active.current) setError(uncertain);
    } finally {
      saving.current = false;
      if (active.current) setPending(false);
    }
  }

  return (
    <BottomSheet open title="Budget and quote" onDismiss={cancel} pending={pending}>
      <PricingFields value={draft} onChange={setDraft} disabled={pending} />
      {conflict && (
        <>
          <p role="alert">
            This event changed. Compare your edits above with the saved details before replacing them.
          </p>
          <PricingSummary title="Currently saved" value={conflict} />
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <Button disabled={invalid} pending={pending} onClick={save}>
        {conflict ? "Replace with my edits" : "Done"}
      </Button>
      <Button tone="secondary" disabled={pending} onClick={cancel}>
        Cancel
      </Button>
    </BottomSheet>
  );
}
