import { workOpen } from "../../../utils/lib/crm/contracts";
import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { type OwnerChange } from "../../../utils/lib/crm/contracts";
import { eventStaff } from "../intake/Review";
import type { EditingState } from "../follow-ups";
import { useCrmSession } from "../session";
import { useRead } from "../useRead";
import { BottomSheet, Button, SelectField } from "../ui";
import { CurrentAssignment, type Assignment } from "../follow-ups/Assignment";
import { saveOwner } from "../saveAssignment";
import s from "./events.module.css";
import { LoadingLine } from "../ui/LoadingLine";

type Props = {
  event: EventRecord;
  onEditingChange?: (state: EditingState) => void;
  onDismiss: () => void;
  onChanged: (saved: boolean) => void;
};

export function OwnerEditor({ event, onDismiss, onChanged, onEditingChange }: Props) {
  const session = useCrmSession();
  const { client } = session;
  const { result, reload } = useRead(useCallback(() => listActiveStaff(client), [client]));
  const [review, setReview] = useState<Assignment>();
  // A late parent refresh must not silently authorize a change against an unseen revision.
  const [opening] = useState(event);
  const baseline = review?.event ?? opening;
  const team = review?.team ?? (result && "data" in result ? result.data : undefined);
  const label = eventStaff(baseline, team);
  const [choice, setChoice] = useState(event.owner_staff_id);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [retry, setRetry] = useState<OwnerChange>();
  const [problem, setProblem] = useState<string>();
  const available = team?.some((rep) => rep.id === choice);
  const open = workOpen(baseline);
  const dirty = choice !== baseline.owner_staff_id;
  useLayoutEffect(() => {
    onEditingChange?.(pending ? "pending" : dirty || retry ? "dirty" : "open");
  }, [dirty, pending, retry, onEditingChange]);
  useLayoutEffect(() => () => onEditingChange?.("closed"), [onEditingChange]);
  async function submit() {
    if (busy.current || (!retry && (problem || !open || !dirty || !available))) return;
    const command = retry ?? {
      event_id: baseline.id,
      revision: baseline.revision,
      owner_staff_id: choice,
      request_id: crypto.randomUUID(),
    };
    busy.current = true;
    setPending(true);
    setProblem(undefined);
    const outcome = await saveOwner(session, command);
    if (typeof outcome === "object") return onChanged(true);
    busy.current = false;
    setPending(false);
    setRetry(outcome === "retry" ? command : undefined);
    setProblem(outcome);
  }
  return (
    <BottomSheet
      title="Change event owner"
      open
      pending={pending}
      onDismiss={() => (problem || review ? onChanged(false) : onDismiss())}
    >
      <form
        data-assignment=""
        className={s.editor}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p>Scheduled visits move to the new owner. Follow-up reminders stay with their current reps.</p>
        {!open ? (
          <p role="alert">This event is closed.</p>
        ) : !team?.length ? (
          !result ? (
            <LoadingLine />
          ) : (
            <>
              <p role="alert">Couldn’t load staff.</p>
              <Button onClick={reload}>Try again</Button>
            </>
          )
        ) : (
          <>
            <SelectField
              label="Event owner"
              value={choice}
              disabled={pending || !!problem}
              onChange={(e) => setChoice(e.target.value)}
            >
              {!available && (
                <option disabled value={choice}>
                  Unavailable rep
                </option>
              )}
              {team.map((rep) => (
                <option key={rep.id} value={rep.id}>
                  {label(rep.id)}
                </option>
              ))}
            </SelectField>
            {problem && (
              <p role="alert">
                {retry
                  ? "Couldn’t confirm the save. Retry the same change."
                  : problem === "denied" || problem === "unverified"
                    ? "The save was denied. Review the current owner before trying again."
                    : problem === "invalid"
                      ? "Choose an active rep."
                      : "The event changed. Your choice hasn’t been applied."}
              </p>
            )}
            {problem && (
              <CurrentAssignment
                session={session}
                eventId={baseline.id}
                unverified={problem === "unverified"}
                onReview={
                  retry
                    ? undefined
                    : (latest) => {
                        setReview(latest);
                        setProblem(undefined);
                      }
                }
              />
            )}
            {review && !problem && <p>Current event owner · {label(baseline.owner_staff_id)}</p>}
            {(!problem || retry) && (
              <Button type="submit" pending={pending} disabled={!retry && (!dirty || !available)}>
                {retry ? "Retry save" : "Save owner"}
              </Button>
            )}
          </>
        )}
      </form>
    </BottomSheet>
  );
}
