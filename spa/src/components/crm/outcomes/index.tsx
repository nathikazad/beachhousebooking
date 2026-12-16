import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import moment from "moment-timezone";
import { FiChevronRight } from "react-icons/fi";
import {
  LOSS_NOTE_LIMIT,
  LOSS_REASONS,
  LOSS_TITLES,
  lossRequirements,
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
type Attempt = { controller: AbortController; posted: boolean };
type Result = "saved" | keyof typeof errors;

async function submit({ client, staff }: Session, command: LossCommand, attempt: Attempt): Promise<Result> {
  const { controller } = attempt;
  const { signal } = controller;
  async function request(): Promise<Result> {
    const {
      data: { session },
      error,
    } = await client.auth.getSession();
    // Session lookup cannot be cancelled. A late answer must never start a write.
    signal.throwIfAborted();
    if (error || !session || session.user.id !== staff.auth_user_id) return "denied";
    attempt.posted = true;
    const response = await fetch("/api/crm/outcomes", {
      method: "POST",
      headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal,
    });
    if (response.status === 401 || response.status === 403) return "denied";
    const body = await response.json();
    if (response.ok && typeof body?.id === "string") return "saved";
    if (response.status === 409) return "stale";
    if (response.status === 400 && body?.kind === "invalid") return "invalid";
    return "uncertain";
  }
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const aborted = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    return await Promise.race([request(), aborted]);
  } catch {
    return attempt.posted ? "uncertain" : "unavailable";
  } finally {
    clearTimeout(timer);
  }
}

const errors = {
  denied: "Couldn’t verify staff access. Check your sign-in.",
  unavailable: "Couldn’t check your sign-in. Try again.",
  invalid: "Couldn’t save this outcome. Check the reason and note.",
  stale: "This event changed. Reload it before choosing an outcome.",
  uncertain: "Couldn’t confirm the save. Retry this decision or close to check the event.",
};

export function dismissOutcome() {
  const dialog = document.querySelector("[data-outcome]")?.closest("dialog[open]");
  if (!dialog) return false;
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}

type Props = {
  event: Pick<EventRecord, "id" | "revision" | "stage" | "contacts" | "sentPrice">;
  onDismiss: () => void;
  onPending: (value: boolean) => void;
  onChanged: (saved: boolean) => void;
};

export function QuoteOutcomeSheet({ event: latest, onDismiss, onPending, onChanged }: Props) {
  const session = useCrmSession();
  // A function recovery or Undo can finish reading the event while this sheet is open.
  const [event] = useState(latest);
  const changed =
    latest.id !== event.id ||
    latest.revision !== event.revision ||
    latest.stage !== event.stage ||
    latest.contacts[0].person.full_name !== event.contacts[0].person.full_name ||
    latest.sentPrice?.id !== event.sentPrice?.id ||
    latest.sentPrice?.amount_paise !== event.sentPrice?.amount_paise ||
    latest.sentPrice?.gst !== event.sentPrice?.gst;
  const [decision, setDecision] = useState<LossCommand["decision"]>();
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<keyof typeof errors>();
  const [retry, setRetry] = useState<LossCommand>();
  const [pending, setPending] = useState(false);
  const active = useRef<Attempt>();
  useLayoutEffect(
    () => () => {
      active.current?.controller.abort();
      active.current = undefined;
    },
    [],
  );
  useLayoutEffect(() => {
    const attempt = active.current;
    if (changed && !retry && attempt && !attempt.posted) attempt.controller.abort();
  }, [changed, retry]);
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
  const requirements = decision && lossRequirements(decision, reason, note);
  const ready = requirements && !requirements.error;
  // An uncertain write can still be checked by replaying the original command.
  const stale = error === "stale" || (changed && !retry && !pending);
  const locked = pending || !!retry || stale;
  function close() {
    if (active.current) return;
    if (retry || stale) onChanged(false);
    else onDismiss();
  }
  async function save(click: React.MouseEvent<HTMLButtonElement>) {
    // An immediate network failure can turn the second tap into an unintended retry.
    if (retry && click.detail > 1) return;
    if (!decision || !ready || stale || active.current) return;
    const command = retry ?? {
      event_id: event.id,
      revision: event.revision,
      quote_id: sent?.id ?? null,
      request_id: crypto.randomUUID(),
      decision,
      reason,
      note: requirements.note,
    };
    const attempt = { controller: new AbortController(), posted: false };
    active.current = attempt;
    onPending(true);
    setPending(true);
    setError(undefined);
    const result = await submit(session, command, attempt);
    if (active.current !== attempt) return;
    active.current = undefined;
    onPending(false);
    setPending(false);
    if (result === "saved") return onChanged(true);
    if (result === "denied") void session.recheck();
    if (result === "uncertain") setRetry(command);
    setError(result);
  }

  return (
    <BottomSheet open title={title} onDismiss={close} pending={pending}>
      <p data-outcome ref={context} className={s.context} tabIndex={-1}>
        {event.contacts[0].person.full_name}
        {sent && " · " + price(sent.amount_paise, sent.gst)}
      </p>
      {!decision && (stale || (quoted && !sent)) ? (
        <>
          <p role="alert">
            {stale ? errors.stale : "Couldn’t find the sent quote. Reload before recording an outcome."}
          </p>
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
            label={requirements?.noteRequired ? "Reason · Required" : "Note · Optional"}
            placeholder={requirements?.noteRequired ? "Describe the reason" : "Add a detail for the team"}
            required={requirements?.noteRequired}
            rows={2}
            maxLength={LOSS_NOTE_LIMIT}
            value={note}
            readOnly={stale}
            disabled={!stale && locked}
            onChange={(e) => setNote(e.target.value)}
          />
          <FormHint>
            {unanswered
              ? "This closes the inquiry as No response. It won’t count as a decline."
              : quoted
                ? "This closes the inquiry and keeps the original quote and event details."
                : "This closes the inquiry without recording a sent quote."}
          </FormHint>
          {stale ? (
            <p role="alert" className={s.error}>
              {errors.stale} Reloading discards your changes. Copy any note you want to keep.
            </p>
          ) : error && (
            <p role="alert" className={s.error}>
              {errors[error]}
            </p>
          )}
          <div className={s.actions}>
            <Button tone="secondary" onClick={close} disabled={pending}>
              {retry ? "Close" : "Cancel"}
            </Button>
            {stale ? (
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
