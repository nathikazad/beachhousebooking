import React, { useState } from "react";
import { isOpenStage } from "../../../utils/lib/crm/contracts";
import { handoffFunctions, handoffSummary } from "../../../utils/lib/crm/handoff";
import { parseRupees } from "../../../utils/lib/crm/pricing";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { BottomSheet, Button, CheckboxTile, FormHint, TextField } from "../ui";
import ui from "../ui/ui.module.css";
import s from "./BookingHandoff.module.css";

type Props = {
  event: EventRecord;
  coveredFunctionIds?: readonly string[];
  refresh: "ready" | "loading" | "failed";
  onRetry: () => void;
  onDismiss: () => void;
};

export function BookingHandoff({ event, coveredFunctionIds = [], refresh, onRetry, onDismiss }: Props) {
  const rows = handoffFunctions(event.functions, coveredFunctionIds);
  return (
    <BottomSheet open title="Prepare a hold" onDismiss={onDismiss}>
      {refresh === "loading" && <p role="status">Checking event details…</p>}
      {refresh === "failed" && (
        <>
          <p role="alert">Couldn’t check the latest event details.</p>
          <Button onClick={onRetry}>Try again</Button>
        </>
      )}
      {!isOpenStage(event.stage) ? (
        <p role="status">This inquiry is no longer open.</p>
      ) : (
        <div hidden={refresh !== "ready"}>
          <Selection key={event.revision} event={event} rows={rows} />
        </div>
      )}
    </BottomSheet>
  );
}

function Selection({ event, rows }: { event: EventRecord; rows: ReturnType<typeof handoffFunctions> }) {
  const available = rows.filter((row) => !row.covered);
  const [ids, setIds] = useState<string[]>(() => (available.length === 1 ? [available[0].id] : []));
  const selected = available.filter((row) => ids.includes(row.id)).map((row) => row.id);
  return (
    <div className={s.stack}>
      <FormHint>
        {!rows.length
          ? "Add a function to this event first."
          : available.length
            ? "Choose the functions to hold. Only Booking can check availability and reserve dates."
            : "All functions are already linked to Booking."}
      </FormHint>
      {rows.map((row) => (
        <CheckboxTile
          key={row.id}
          label={`${row.number}. ${row.name} · ${row.event_date ?? "Date pending"}${row.start_time ? " · " + row.start_time.slice(0, 5) + " IST" : ""}${row.covered ? " · Already linked" : ""}`}
          disabled={row.covered}
          checked={selected.includes(row.id)}
          onChange={(e) =>
            setIds(e.target.checked ? [...selected, row.id] : selected.filter((id) => id !== row.id))
          }
        />
      ))}
      {selected.length > 0 && (
        <Review key={selected.join(",")} event={event} rows={rows} selected={selected} />
      )}
    </div>
  );
}

function Review({
  event,
  rows,
  selected,
}: {
  event: EventRecord;
  rows: ReturnType<typeof handoffFunctions>;
  selected: string[];
}) {
  const [amount, setAmount] = useState("");
  let agreedQuote = null;
  let error;
  try {
    agreedQuote = parseRupees(amount, "estimate_paise");
  } catch {
    error = "Enter ₹0 or more with up to two decimal places.";
  }
  const summary = handoffSummary(event.contacts, rows, selected, agreedQuote);
  return (
    <>
      <TextField
        label="Agreed quote (₹) · Optional"
        hint="Only for these functions. Changing the selection clears this amount."
        inputMode="decimal"
        autoComplete="off"
        value={amount}
        placeholder="Unknown"
        error={error}
        onChange={(e) => setAmount(e.target.value)}
      />
      {!error && summary && <Summary key={summary} text={summary} />}
    </>
  );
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
      <div className={s.summary}>{text}</div>
      <Button tone="secondary" pending={status === "copying"} onClick={copy}>
        Copy summary
      </Button>
      {status === "copied" && <p role="status">Summary copied</p>}
      {status === "failed" && (
        <p role="alert">Couldn’t copy. Select the summary above and copy it manually.</p>
      )}
      <a className={ui.button} href="/protected/booking/create" target="_blank" rel="noopener noreferrer">
        Open Booking ↗
      </a>
      <FormHint>Opens in a new tab. If asked to sign in, come back here and open Booking again.</FormHint>
    </>
  );
}
