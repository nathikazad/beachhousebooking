import React, { useCallback, useRef, useState } from "react";
import type { ReopenCommand } from "../../../utils/lib/crm/contracts";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import { gstLabel, type Gst } from "../../../utils/lib/crm/quotes";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { ReopenFields } from "../follow-ups/FollowUpFields";
import { initialDraft, reminder, type Session, type Staff } from "../follow-ups/model";
import { useCrmSession } from "../session";
import { BottomSheet, Button } from "../ui";
import { useRead } from "../useRead";
import s from "../follow-ups/work.module.css";

type Props = {
  event: EventRecord;
  loss: {
    id: string;
    previous_stage: "quote_sent" | "new_inquiry";
    owner_staff_id: string;
    amount_paise: number | null;
    gst: Gst | null;
  };
  onDismiss: () => void;
  onChanged: (committed: boolean) => void;
  onPending: (pending: boolean) => void;
};

async function submit({ client, staff }: Session, command: ReopenCommand) {
  try {
    const { data, error } = await client.auth.getSession();
    if (error || !data.session || data.session.user.id !== staff.auth_user_id) return "denied";
    const response = await fetch("/api/crm/reopen", {
      method: "POST",
      headers: { Authorization: "Bearer " + data.session.access_token, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401 || response.status === 403) return "denied";
    if (response.status === 409) return "stale";
    if (response.status === 400) return "invalid";
    if (response.ok && typeof (await response.json())?.id === "string") return "saved";
  } catch {
    // The decision may already be committed. Retry only the frozen request.
  }
  return "uncertain";
}

export function ReopenSheet(props: Props) {
  const session = useCrmSession();
  const { client } = session;
  const team = useCallback(() => listActiveStaff(client), [client]);
  const { result, reload } = useRead(team);
  const [pending, setPending] = useState(false);
  // A background read must not silently retarget a draft to a different decision or revision.
  const [{ event, loss }] = useState(() => ({ event: props.event, loss: props.loss }));
  return (
    <BottomSheet title="Reopen inquiry?" open pending={pending} onDismiss={props.onDismiss}>
      <p>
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
  onDismiss,
  onPending,
  onChanged,
}: Props & { team: Staff[]; session: Session; pending: boolean }) {
  const [owner, setOwner] = useState(() =>
    team.some((m) => m.id === loss.owner_staff_id) ? loss.owner_staff_id : "",
  );
  const [draft, setDraft] = useState(() => ({
    ...initialDraft(event, owner || session.staff.id, undefined, new Date()),
    date: "",
  }));
  const [problem, setProblem] = useState<"denied" | "stale" | "invalid" | "uncertain">();
  const [retry, setRetry] = useState<ReopenCommand>();
  const busy = useRef(false);
  const reload = problem === "stale" || problem === "denied";
  const ready = owner && draft.date && draft.time && draft.recipient_contact_id && draft.assignee_staff_id;
  async function save() {
    if (busy.current || !ready || reload) return;
    busy.current = true;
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
    const result = await submit(session, command);
    busy.current = false;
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
        {problem === "stale" && <p role="alert">This event changed. Check the latest decision.</p>}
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
