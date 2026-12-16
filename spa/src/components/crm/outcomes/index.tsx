import React, { useEffect, useRef, useState } from "react";
import moment from "moment-timezone";
import { FiChevronRight } from "react-icons/fi";
import {
  LOSS_NOTE_LIMIT,
  LOSS_REASONS,
  LOSS_TITLES,
  type Loss,
  type LossCommand,
  type Reason,
} from "../../../utils/lib/crm/outcomes";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import { gstLabel, type Gst } from "../../../utils/lib/crm/quotes";
import { staffLabel } from "../../../utils/lib/crm/workspace";
import { useCrmSession } from "../session";
import { BottomSheet, Button, FormHint, TextAction, TextAreaField, Toast } from "../ui";
import s from "./outcomes.module.css";

function price(amount: number, gst: Gst | null) {
  return formatRupees(amount) + (gst ? " · " + gstLabel(gst) : "");
}

export function LostDecision({ loss, action }: { loss: Loss; action?: React.ReactNode }) {
  return (
    <section className={s.decision} aria-label="Loss details">
      <div className={s.title}>
        <strong>{LOSS_TITLES[loss.kind]}</strong>
        {action}
      </div>
      {loss.amount_paise !== null && <p>Offered · {price(loss.amount_paise, loss.gst)}</p>}
      {loss.reason && <p>{loss.reason}</p>}
      {loss.note && <p className={s.note}>{loss.note}</p>}
      <small>
        {staffLabel(loss.actor.display_name)} ·{" "}
        {moment(loss.occurred_at).tz("Asia/Kolkata").format("D MMM YYYY · h:mm a")}
      </small>
    </section>
  );
}

export function LossToast({ saved }: { saved: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    setShow(saved);
    if (!saved) return;
    const timer = setTimeout(() => setShow(false), 3000);
    return () => clearTimeout(timer);
  }, [saved]);
  return <Toast message={show ? "Marked as lost" : null} />;
}

type Session = ReturnType<typeof useCrmSession>;
async function submit({ client, staff }: Session, command: LossCommand) {
  try {
    const {
      data: { session },
      error,
    } = await client.auth.getSession();
    if (error || !session || session.user.id !== staff.auth_user_id) return "denied";
    const response = await fetch("/api/crm/outcomes", {
      method: "POST",
      headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(30000),
    });
    if (response.status === 401 || response.status === 403) return "denied";
    const body = await response.json();
    if (response.ok && typeof body?.id === "string") return "saved";
    if (response.status === 409) return "stale";
    if (response.status === 400 && body?.kind === "invalid") return "invalid";
  } catch {
    // Retry only this exact decision if the server may already have committed.
  }
  return "uncertain";
}

const errors = {
  denied: "Couldn’t verify staff access. Check your sign-in.",
  invalid: "Couldn’t save this outcome. Check the reason and note.",
  stale: "This event changed. Reload it before choosing an outcome.",
  uncertain: "Couldn’t confirm the save. Retry this decision or close to check the event.",
};

type Props = {
  event: Pick<EventRecord, "id" | "revision" | "stage" | "contacts" | "sentPrice">;
  onDismiss: () => void;
  onPending: (value: boolean) => void;
  onChanged: (saved: boolean) => void;
};

export function QuoteOutcomeSheet({ event, onDismiss, onPending, onChanged }: Props) {
  const session = useCrmSession();
  const [decision, setDecision] = useState<LossCommand["decision"]>();
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<keyof typeof errors>();
  const [retry, setRetry] = useState<LossCommand>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const context = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (decision) context.current?.focus();
  }, [decision]);

  const quoted = event.stage === "quote_sent";
  const sent = quoted ? event.sentPrice : undefined;
  const decline = quoted ? "Quote declined" : "Inquiry declined";
  const unanswered = decision === "no_response";
  const title = !decision
    ? quoted
      ? "Quote outcome"
      : "Inquiry outcome"
    : unanswered
      ? "No response"
      : decline;
  const ready = unanswered || (reason && (reason !== "Other" || !!note.trim()));
  const locked = pending || !!retry || error === "stale";
  function close() {
    if (busy.current) return;
    if (retry || error === "stale") onChanged(false);
    else onDismiss();
  }
  async function save(click: React.MouseEvent<HTMLButtonElement>) {
    // An immediate network failure can turn the second tap into an unintended retry.
    if (retry && click.detail > 1) return;
    if (!decision || !ready || busy.current) return;
    const command = retry ?? {
      event_id: event.id,
      revision: event.revision,
      quote_id: sent?.id ?? null,
      request_id: crypto.randomUUID(),
      decision,
      reason,
      note: note.trim() || null,
    };
    busy.current = true;
    onPending(true);
    setPending(true);
    setError(undefined);
    const result = await submit(session, command);
    busy.current = false;
    onPending(false);
    setPending(false);
    if (result === "saved") return onChanged(true);
    if (result === "denied") void session.recheck();
    if (result === "uncertain") setRetry(command);
    setError(result);
  }

  return (
    <BottomSheet open title={title} onDismiss={close} pending={pending}>
      <p ref={context} className={s.context} tabIndex={-1}>
        {event.contacts[0].person.full_name}
        {sent && " · " + price(sent.amount_paise, sent.gst)}
      </p>
      {quoted && !sent ? (
        <>
          <p role="alert">Couldn’t find the sent quote. Reload before recording an outcome.</p>
          <Button onClick={() => onChanged(false)}>Reload event</Button>
        </>
      ) : !decision ? (
        <>
          <div className={s.options}>
            {(["declined", "no_response"] as const).map((key) => (
              <button type="button" key={key} onClick={() => setDecision(key)}>
                <span>
                  <strong>{key === "declined" ? decline : "No response"}</strong>
                  <small>
                    {key === "declined"
                      ? "The customer decided not to book."
                      : "Close without a customer reply."}
                  </small>
                </span>
                <FiChevronRight aria-hidden />
              </button>
            ))}
          </div>
          <TextAction className={s.cancel} onClick={close}>Cancel</TextAction>
        </>
      ) : (
        <>
          {!unanswered && (
            <fieldset disabled={locked}>
              <legend className={s.legend}>Why did they decline?</legend>
              <div className={s.reasons}>
                {LOSS_REASONS.map((choice) => (
                  <label key={choice}>
                    {choice}
                    <input
                      type="radio"
                      name="loss-reason"
                      value={choice}
                      checked={reason === choice}
                      onChange={() => setReason(choice)}
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <TextAreaField
            label={reason === "Other" ? "Reason · Required" : "Note · Optional"}
            placeholder={reason === "Other" ? "Describe the reason" : "Add a detail for the team"}
            required={reason === "Other"}
            rows={2}
            maxLength={LOSS_NOTE_LIMIT}
            value={note}
            disabled={locked}
            onChange={(e) => setNote(e.target.value)}
          />
          <FormHint>
            {unanswered
              ? "This closes the inquiry as No response. It won’t count as a decline."
              : quoted
                ? "This closes the inquiry and keeps the original quote and event details."
                : "This closes the inquiry without recording a sent quote."}
          </FormHint>
          {error && (
            <p role="alert" className={s.error}>
              {errors[error]}
            </p>
          )}
          <div className={s.actions}>
            <Button tone="secondary" onClick={close} disabled={pending}>
              {retry ? "Close" : "Cancel"}
            </Button>
            {error === "stale" ? (
              <Button onClick={close}>Reload event</Button>
            ) : (
              <Button pending={pending} disabled={!ready} onClick={save}>
                {retry ? "Retry save" : "Mark as lost"}
              </Button>
            )}
          </div>
        </>
      )}
    </BottomSheet>
  );
}
