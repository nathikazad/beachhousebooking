import { needsStageReview } from "../../../utils/lib/crm/contracts";
import React, { useLayoutEffect, useRef, useState } from "react";
import { FiCheck, FiCheckCircle, FiChevronRight, FiCircle, FiClock, FiSend, FiXCircle } from "react-icons/fi";
import { STAGES } from "../../../utils/lib/crm/contracts";
import { stageLabel } from "../../../utils/lib/crm/labels";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { useCrmSession } from "../session";
import { BottomSheet, Button, FormHint } from "../ui";
import { submitDecision, type Attempt, type DecisionChange, type OpenStageCommand } from "./submit";
import s from "./outcomes.module.css";

const icons = {
  new_inquiry: FiCircle,
  quote_sent: FiSend,
  pre_confirmed: FiClock,
  confirmed: FiCheckCircle,
  lost: FiXCircle,
};
const explanations = {
  pre_confirmed: "Automatic when you hold a date",
  confirmed: "Automatic when confirmed in Booking",
};

type Props = {
  event: EventRecord;
  onDismiss: () => void;
  onLost: () => void;
  onPending: (pending: boolean) => void;
  onChanged: (change: DecisionChange) => void;
};

export function StageSheet({ event: latest, onDismiss, onChanged, onPending, onLost }: Props) {
  const session = useCrmSession();
  const [event] = useState(latest);
  const [pending, setPending] = useState(false);
  const [assign, setAssign] = useState(false);
  const [retry, setRetry] = useState<OpenStageCommand>();
  const [error, setError] = useState<string>();
  const active = useRef<Attempt>();
  useLayoutEffect(
    () => () => {
      active.current?.controller.abort();
      active.current = undefined;
    },
    [],
  );
  const stale = latest.id !== event.id || latest.revision !== event.revision;
  const automatic = event.stage === "pre_confirmed" || event.stage === "confirmed";
  const unknown = needsStageReview(event);
  const needsOwner = event.stage === "lost" && event.owner?.active === false;
  const reassign = !automatic && event.stage !== "lost" && event.owner?.active === false;
  const locked = pending || !!retry || !!error || stale;
  function dismiss() {
    if (active.current) return;
    if (retry || stale || error) onChanged("refresh");
    else onDismiss();
  }
  async function save(command: OpenStageCommand) {
    if (active.current) return;
    const attempt = { controller: new AbortController(), posted: false };
    active.current = attempt;
    setPending(true);
    onPending(true);
    const result = await submitDecision(session, { endpoint: "/api/crm/open-stage", command }, attempt);
    if (active.current !== attempt) return;
    active.current = undefined;
    setPending(false);
    onPending(false);
    if (result === "saved" || result === "replayed") return onChanged(result);
    if (result === "denied") void session.recheck();
    if (result === "uncertain") setRetry(command);
    else {
      setRetry(undefined);
      setError(
        result === "denied"
          ? "Check your staff access before trying again."
          : "Couldn’t update the stage. Refresh the event before trying again.",
      );
    }
  }
  return (
    <BottomSheet open title="Change stage" pending={pending} onDismiss={dismiss}>
      <div data-outcome className={s.options}>
        {STAGES.map((stage) => {
          const current = !unknown && stage === event.stage;
          const Icon = icons[stage];
          const hint = stage === "pre_confirmed" || stage === "confirmed" ? explanations[stage] : undefined;
          return (
            <button
              key={stage}
              type="button"
              className={s.stage}
              aria-pressed={current}
              disabled={
                locked || (!current && (!!hint || automatic || reassign || (event.booking_review || event.bookingUnverified) || (needsOwner && !assign)))
              }
              onClick={() => {
                if (current) return dismiss();
                if (stage === "lost") return onLost();
                if (stage === "new_inquiry" || stage === "quote_sent")
                  void save({
                    event_id: event.id,
                    revision: event.revision,
                    stage,
                    request_id: crypto.randomUUID(),
                    ...(needsOwner && { assign_to_me: true as const }),
                  });
              }}
            >
              <Icon aria-hidden />
              <span>
                {stage === "new_inquiry" ? "New inquiry" : stageLabel(stage)}
                {hint && <small>{hint}</small>}
              </span>
              {current ? <FiCheck aria-hidden /> : stage === "lost" && <FiChevronRight aria-hidden />}
            </button>
          );
        })}
      </div>
      {unknown && (
        <FormHint>
          The earlier stage is unknown. Check Progress updates, then choose the correct stage.
        </FormHint>
      )}
      {reassign && <FormHint>Choose an active owner in Event details before changing stage.</FormHint>}
      {needsOwner && !(event.booking_review || event.bookingUnverified) && (
        <label className={s.assign}>
          <input
            type="checkbox"
            checked={assign}
            disabled={locked}
            onChange={(e) => setAssign(e.target.checked)}
          />
          The previous owner is inactive. Assign this inquiry to me when reopening.
        </label>
      )}
      {(event.booking_review || event.bookingUnverified) ? (
        <FormHint>Check Booking and refresh before changing the stage.</FormHint>
      ) : automatic ? (
        <FormHint>
          {event.stage === "confirmed"
            ? "Manage confirmations in Booking."
            : "Use Release hold on each held function to change the stage."}
        </FormHint>
      ) : (
        event.stage === "lost" && (
          <FormHint>
            Choose New inquiry or Quote sent to reopen. Previous loss details stay in history. Closed work stays
            closed.
          </FormHint>
        )
      )}
      {retry ? (
        <>
          <p role="alert">Couldn’t confirm the save. Retry the same change or refresh the event.</p>
          <Button pending={pending} onClick={() => void save(retry)}>
            Retry save
          </Button>
        </>
      ) : (
        (error || stale) && <p role="alert">{error ?? "The event changed. Refresh before choosing a stage."}</p>
      )}
      {(retry || error || stale) && (
        <Button disabled={pending} tone="secondary" onClick={dismiss}>
          Refresh event
        </Button>
      )}
    </BottomSheet>
  );
}
