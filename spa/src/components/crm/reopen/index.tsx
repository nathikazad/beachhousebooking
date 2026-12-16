import type { Loss } from "../../../utils/lib/crm/outcomes";
import { submitDecision, type Attempt } from "../outcomes/submit";
import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ReopenCommand } from "../../../utils/lib/crm/contracts";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import { gstLabel } from "../../../utils/lib/crm/quotes";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { ReopenFields } from "../follow-ups/FollowUpFields";
import { initialDraft, reminder, type Session, type Staff } from "../follow-ups/model";
import { useCrmSession } from "../session";
import { BottomSheet, Button } from "../ui";
import { useRead } from "../useRead";
import s from "../follow-ups/work.module.css";

type Props = {
  event: EventRecord;
  loss: Pick<Loss, "id" | "previous_stage" | "owner_staff_id" | "amount_paise" | "gst">;
  onDismiss: () => void;
  onChanged: (committed: boolean) => void;
  onPending: (pending: boolean) => void;
};

export function ReopenSheet(props: Props) {
  const session = useCrmSession();
  const { client } = session;
  const team = useCallback(() => listActiveStaff(client), [client]);
  const { result, reload } = useRead(team);
  const [pending, setPending] = useState(false);
  // A background read must not silently retarget a draft to a different decision or revision.
  const [{ event, loss }] = useState(() => ({ event: props.event, loss: props.loss }));
  const changed =
    props.event.id !== event.id ||
    props.event.revision !== event.revision ||
    props.event.stage !== "lost" ||
    props.loss.id !== loss.id;
  return (
    <BottomSheet title="Reopen inquiry?" open pending={pending} onDismiss={props.onDismiss}>
      <p data-outcome>
        {event.contacts[0].person.full_name}
        {loss.amount_paise !== null &&
          " · " + formatRupees(loss.amount_paise) + (loss.gst ? " · " + gstLabel(loss.gst) : "")}
      </p>
      <p>
        Return to {loss.previous_stage === "quote_sent" ? "Quote sent" : "New inquiry"} and keep the original
        decision in Progress updates.
      </p>
      {!result ? (
        <p role="status">Loading staff…</p>
      ) : "failed" in result || !result.data.length ? (
        <>
          <p role="alert">Couldn’t load active staff.</p>
          <Button onClick={reload}>Try again</Button>
        </>
      ) : (
        <Form
          {...props}
          event={event}
          loss={loss}
          changed={changed}
          team={result.data}
          session={session}
          pending={pending}
          onPending={(value) => {
            setPending(value);
            props.onPending(value);
          }}
        />
      )}
    </BottomSheet>
  );
}

function Form({
  event,
  loss,
  team,
  session,
  pending,
  changed,
  onDismiss,
  onPending,
  onChanged,
}: Props & { team: Staff[]; session: Session; pending: boolean; changed: boolean }) {
  const [owner, setOwner] = useState(() =>
    team.some((m) => m.id === loss.owner_staff_id) ? loss.owner_staff_id : "",
  );
  const [draft, setDraft] = useState(() => ({
    ...initialDraft(event, owner || session.staff.id, undefined, new Date()),
    date: "",
  }));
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
  const reload = stale || problem === "denied";
  const ready = owner && draft.date && draft.time && draft.recipient_contact_id && draft.assignee_staff_id;
  async function save() {
    if (active.current || !ready || reload) return;
    const attempt = { controller: new AbortController(), posted: false };
    active.current = attempt;
    onPending(true);
    setProblem(undefined);
    const command = retry ?? {
      event_id: event.id,
      revision: event.revision,
      loss_id: loss.id,
      owner_staff_id: owner,
      request_id: crypto.randomUUID(),
      item: reminder(draft),
    };
    const result = await submitDecision(session, command, attempt);
    if (active.current !== attempt) return;
    active.current = undefined;
    onPending(false);
    if (result === "saved") return onChanged(true);
    setProblem(result);
    if (result === "uncertain") setRetry(command);
    if (result === "invalid") setRetry(undefined);
    if (result === "denied") void session.recheck();
  }
  const close = () => (retry || reload ? onChanged(false) : onDismiss());
  return (
    <form
      className={s.form}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <ReopenFields
        event={event}
        owner={owner}
        onOwner={setOwner}
        team={team}
        draft={draft}
        onDraft={setDraft}
        disabled={pending || !!retry || reload}
      />
      <div className={s.footer}>
        {problem === "invalid" && <p role="alert">Check the active owner, contact, rep and reminder time.</p>}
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
            {retry || reload ? "Refresh event" : "Cancel"}
          </Button>
          {!reload && (
            <Button type="submit" pending={pending} disabled={!ready}>
              {retry ? "Retry reopening" : "Reopen inquiry"}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
