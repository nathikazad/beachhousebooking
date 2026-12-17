import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ReopenCommand } from "../../../utils/lib/crm/contracts";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import { gstLabel } from "../../../utils/lib/crm/quotes";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { ReopenFields } from "../follow-ups/FollowUpFields";
import { initialDraft, reminder, type Draft } from "../follow-ups/model";
import { submitDecision, type Attempt, type DecisionChange } from "../outcomes/submit";
import { useCrmSession } from "../session";
import { BottomSheet, Button } from "../ui";
import { useRead } from "../useRead";
import s from "../follow-ups/work.module.css";

type Props = {
  event: EventRecord;
  onDismiss: () => void;
  onChanged: (change: DecisionChange) => void;
  onPending: (pending: boolean) => void;
};

export function ReopenSheet({ event: latest, onDismiss, onChanged, onPending }: Props) {
  const session = useCrmSession();
  const { client, staff } = session;
  const load = useCallback(() => listActiveStaff(client), [client]);
  const { result, reload } = useRead(load);
  const team = result && "data" in result ? result.data : [];
  // A background read must not retarget the draft or an outstanding request.
  const [event] = useState(latest);
  const { loss } = event;
  const changed =
    latest.id !== event.id ||
    latest.revision !== event.revision ||
    latest.stage !== "lost" ||
    !loss ||
    latest.loss?.id !== loss.id;
  const [ownerId, setOwner] = useState(loss?.owner_staff_id);
  const [edits, setDraft] = useState<Draft>();
  const activeId = (id?: string) => team.find((member) => member.id === id)?.id ?? "";
  const owner = activeId(ownerId);
  // Only default the assignee before editing. A removed rep needs an explicit replacement.
  const draft = edits
    ? { ...edits, assignee_staff_id: activeId(edits.assignee_staff_id) }
    : {
        ...initialDraft(event, activeId(loss?.owner_staff_id) || activeId(staff.id), undefined, new Date()),
        date: "",
      };
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<"unavailable" | "denied" | "stale" | "invalid" | "uncertain">();
  const [retry, setRetry] = useState<ReopenCommand>();
  const active = useRef<Attempt>();
  useLayoutEffect(
    () => () => {
      active.current?.controller.abort();
      active.current = undefined;
    },
    [],
  );
  useLayoutEffect(() => {
    if (changed && !retry && !active.current?.posted) active.current?.controller.abort();
  }, [changed, retry]);

  const stale = problem === "stale" || (changed && !retry && !pending);
  const blocked = stale || problem === "denied";
  const refresh = blocked || !!retry;
  function close() {
    if (active.current) return;
    if (refresh) onChanged("refresh");
    else onDismiss();
  }

  const ready =
    !!retry || !!(owner && draft.date && draft.time && draft.recipient_contact_id && draft.assignee_staff_id);
  async function save() {
    if (active.current || !ready || blocked || !loss) return;
    const command = retry ?? {
      event_id: event.id,
      revision: event.revision,
      loss_id: loss.id,
      owner_staff_id: owner,
      request_id: crypto.randomUUID(),
      item: reminder(draft),
    };
    const attempt = { controller: new AbortController(), posted: false };
    active.current = attempt;
    setPending(true);
    onPending(true);
    setProblem(undefined);
    const outcome = await submitDecision(session, { endpoint: "/api/crm/reopen", command }, attempt);
    if (active.current !== attempt) return;
    active.current = undefined;
    setPending(false);
    onPending(false);
    if (outcome === "saved" || outcome === "replayed") return onChanged(outcome);
    setProblem(outcome);
    if (outcome === "uncertain") setRetry(command);
    if (outcome === "invalid") {
      setRetry(undefined);
      reload();
    }
    if (outcome === "denied") void session.recheck();
  }

  return (
    <BottomSheet title="Reopen inquiry?" open pending={pending} onDismiss={close}>
      <p data-outcome>
        {event.contacts[0].person.full_name}
        {loss &&
          loss.amount_paise !== null &&
          " · " + formatRupees(loss.amount_paise) + (loss.gst ? " · " + gstLabel(loss.gst) : "")}
      </p>
      {loss && (
        <p>
          Return to {loss.previous_stage === "quote_sent" ? "Quote sent" : "New inquiry"} and keep the original
          decision in Progress updates.
        </p>
      )}
      <form
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {team.length ? (
          <ReopenFields
            event={event}
            owner={owner}
            onOwner={setOwner}
            team={team}
            staffId={staff.id}
            draft={draft}
            onDraft={setDraft}
            disabled={pending || refresh}
          />
        ) : blocked ? null : !result ? (
          <p role="status">Loading staff…</p>
        ) : (
          <>
            <p role="alert">Couldn’t load active staff.</p>
            <Button onClick={reload}>Try again</Button>
          </>
        )}
        <div className={s.footer} data-sheet-actions="">
          {problem === "invalid" && !!team.length && !stale && (
            <p role="alert">Check the active owner, contact, rep and reminder time.</p>
          )}
          {problem === "unavailable" && !stale && <p role="alert">Couldn’t check your sign-in. Try again.</p>}
          {stale && <p role="alert">This event changed. Check the latest decision.</p>}
          {problem === "denied" && <p role="alert">Check your staff access and refresh the event.</p>}
          {problem === "uncertain" && (
            <p role="alert">
              Couldn’t confirm whether the inquiry reopened. Retry the same request or refresh the event.
            </p>
          )}
          <div className={s.actions}>
            <Button tone="secondary" onClick={close} disabled={pending}>
              {refresh ? "Refresh event" : "Cancel"}
            </Button>
            {!blocked && (!!team.length || retry) && (
              <Button
                type="submit"
                pending={pending}
                disabled={!ready}
                onClick={(e) => {
                  // A fast failure can turn the second tap into a retry.
                  if (e.detail > 1) e.preventDefault();
                }}
              >
                {retry ? "Retry reopening" : "Reopen inquiry"}
              </Button>
            )}
          </div>
        </div>
      </form>
    </BottomSheet>
  );
}
