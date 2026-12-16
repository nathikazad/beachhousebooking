import React, { useCallback, useRef, useState } from "react";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import type { OwnerChange } from "../../../utils/lib/crm/contracts";
import { repLabels } from "../../../utils/lib/crm/labels";
import { useCrmSession } from "../session";
import { useRead } from "../useRead";
import { BottomSheet, Button, SelectField } from "../ui";
import { CurrentAssignment, type Assignment } from "../follow-ups/Assignment";
import { save } from "../follow-ups/model";
import s from "./events.module.css";

type Props = {
  event: EventRecord;
  onDismiss: () => void;
  onChanged: (saved: boolean) => void;
};

export function OwnerEditor({ event, onDismiss, onChanged }: Props) {
  const session = useCrmSession();
  const { client } = session;
  const { result, reload } = useRead(useCallback(() => listActiveStaff(client), [client]));
  const [review, setReview] = useState<Assignment>();
  const baseline = review?.event ?? event;
  const team = review?.team ?? (result && "data" in result ? result.data : undefined);
  const label = repLabels(team ?? []);
  const [choice, setChoice] = useState(event.owner_staff_id);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [retry, setRetry] = useState<OwnerChange>();
  const [problem, setProblem] = useState<string>();
  const available = team?.some((rep) => rep.id === choice);
  const dirty = choice !== baseline.owner_staff_id;
  async function submit() {
    if (busy.current || (!retry && (problem || !dirty || !available))) return;
    const command = retry ?? {
      event_id: event.id,
      revision: baseline.revision,
      owner_staff_id: choice,
      request_id: crypto.randomUUID(),
    };
    busy.current = true;
    setPending(true);
    setProblem(undefined);
    const outcome = await save(session, command);
    if (outcome === "saved") return onChanged(true);
    busy.current = false;
    setPending(false);
    setRetry(outcome === "retry" ? command : undefined);
    setProblem(outcome);
    if (outcome === "denied") void session.recheck();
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
        <p>Follow-ups stay with their current reps.</p>
        {!team?.length ? (
          !result ? (
            <p role="status">Loading staff…</p>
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
                  : problem === "denied"
                    ? "Check your staff access."
                    : problem === "invalid"
                      ? "Choose an active rep."
                      : "The event changed. Your choice hasn’t been applied."}
              </p>
            )}
            {problem && problem !== "denied" && (
              <CurrentAssignment
                session={session}
                eventId={event.id}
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
