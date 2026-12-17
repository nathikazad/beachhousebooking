import React, { useState } from "react";
import { bookingStatus } from "../../../utils/lib/crm/bookingLinks";
import { isOpenStage } from "../../../utils/lib/crm/contracts";
import { functionDraft, scheduleLabel } from "../../../utils/lib/crm/functions";
import {
  handoffFunctions,
  handoffSelection,
  handoffSummary,
  type BookingCoverage,
} from "../../../utils/lib/crm/handoff";
import { parseRupees } from "../../../utils/lib/crm/pricing";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { BottomSheet, Button, CheckboxTile, FormHint, TextAreaField, TextField } from "../ui";
import ui from "../ui/ui.module.css";
import s from "./BookingHandoff.module.css";

type Props = {
  event: EventRecord;
  bookings: BookingCoverage | null | undefined;
  onRetry: () => void;
  onDismiss: () => void;
};

export function BookingHandoff({ event, bookings, onRetry, onDismiss }: Props) {
  return (
    <BottomSheet open title="Prepare a hold" onDismiss={onDismiss}>
      {bookings === undefined && <p role="status">Checking event details and Booking links…</p>}
      {bookings === null && (
        <>
          <p role="alert">Couldn’t check the latest event details and Booking links.</p>
          <Button onClick={onRetry}>Try again</Button>
        </>
      )}
      {!isOpenStage(event.stage) ? (
        <p role="status">This inquiry is no longer open.</p>
      ) : (
        <Selection key={event.id} event={event} bookings={bookings} />
      )}
    </BottomSheet>
  );
}

type Draft = { ids: string[]; key: string; amount: string; changed: boolean };

function functionLabel(row: ReturnType<typeof handoffFunctions>[number]) {
  const parts = [`${row.number}. ${row.name}`];
  if (row.state === "review") parts.push("Needs review", bookingStatus(row.status));
  if (row.state === "covered") parts.push("Covered");
  parts.push(scheduleLabel(functionDraft(row)));
  return parts.join(" · ");
}

function Selection({ event, bookings }: Pick<Props, "event" | "bookings">) {
  const [draft, setDraft] = useState<Draft>();
  if (!bookings) return null;

  const rows = handoffFunctions(event.functions, bookings);
  const available = rows.filter((row) => row.state === "unlinked");
  const needsReview = rows.some((row) => row.state === "review");
  const ids = draft?.ids ?? (available.length === 1 ? [available[0].id] : []);
  const selection = handoffSelection(event.contacts, rows, ids);

  // Seed once from the first verified read. Drop unavailable IDs and stale
  // amounts before rendering any copyable text, even if the change is undone later.
  if (!draft || draft.key !== selection.key) {
    setDraft({
      ids: selection.selected.map((row) => row.id),
      key: selection.key,
      amount: "",
      changed: ids.length > 0 && !!draft,
    });
    return null;
  }

  function choose(next: string[]) {
    const { key } = handoffSelection(event.contacts, rows, next);
    setDraft({ ids: next, key, amount: "", changed: false });
  }

  const amount = draft.amount;
  let agreedQuote = null;
  let error;
  try {
    agreedQuote = parseRupees(amount, "estimate_paise");
  } catch {
    error = "Enter ₹0 or more with up to two decimal places.";
  }
  const summary = handoffSummary(selection, agreedQuote);
  return (
    <div className={s.stack}>
      {needsReview ? (
        <p role="status" className={s.review}>
          Functions marked “Needs review” may still be reserved. Check the Bookings section in Event details.
          {!available.length && " No functions are ready for a new hold."}
        </p>
      ) : (
        <FormHint>
          {!rows.length
            ? "Add a function to this event first."
            : available.length
              ? "Choose the functions to hold. Only Booking can check availability and reserve dates."
              : "All functions are already linked to Booking."}
        </FormHint>
      )}
      {draft.changed && (
        <p role="alert">
          The customer or selected functions changed. Check the details and quote before copying.
        </p>
      )}
      {rows.map((row) => (
        <CheckboxTile
          key={row.id}
          label={functionLabel(row)}
          disabled={row.state !== "unlinked"}
          checked={ids.includes(row.id)}
          onChange={(e) => choose(e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id))}
        />
      ))}
      {ids.length > 0 && (
        <TextField
          label="Agreed quote (₹) · Optional"
          hint="Only for these functions. Changing the selection clears this amount."
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          placeholder="Unknown"
          error={error}
          onChange={(e) => setDraft({ ...draft, amount: e.target.value, changed: false })}
        />
      )}
      {!error && summary && <Summary key={selection.key + summary} text={summary} />}
    </div>
  );
}

function selectSummary(field: HTMLTextAreaElement | null) {
  field?.focus();
  field?.select();
}

function Summary({ text }: { text: string }) {
  const [status, setStatus] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  async function copy() {
    setStatus("copying");
    try {
      await navigator.clipboard.writeText(text);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <>
      <h3>Booking summary</h3>
      {status === "failed" ? (
        <TextAreaField label="Summary for manual copy" readOnly rows={8} value={text} ref={selectSummary} />
      ) : (
        <div className={s.summary}>{text}</div>
      )}
      <Button tone="secondary" pending={status === "copying"} onClick={copy}>
        Copy summary
      </Button>
      {status === "copied" && <p role="status">Summary copied</p>}
      {status === "failed" && <p role="alert">Couldn’t copy. Copy the selected text manually.</p>}
      <a className={ui.button} href="/protected/booking/create" target="_blank" rel="noopener noreferrer">
        Open Booking ↗
      </a>
      <FormHint>Opens in a new tab. If asked to sign in, come back here and open Booking again.</FormHint>
    </>
  );
}
