import React, { useEffect, useRef, useState } from "react";
import { repLabels } from "../../../utils/lib/crm/labels";
import Link from "next/link";
import {
  BottomSheet,
  Button,
  FormHint,
  SegmentedControl,
  SelectField,
  TextAreaField,
  TextField,
  TextAction,
} from "../ui";
import { getEvent, listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { india } from "../../../utils/lib/crm/today";
import type { FollowUpChange } from "../../../utils/lib/crm/contracts";
import {
  actions,
  actionName,
  context,
  initialDraft,
  reminder,
  save,
  type Session,
  type Staff,
  type Work,
} from "./model";
import s from "./work.module.css";

type Props = {
  session: Session;
  eventId: string;
  revision: number;
  workId?: string;
  fromToday?: boolean;
  onDismiss: () => void;
  onSaved: () => void;
};

export function Editor(props: Props) {
  const {
    session: { client, recheck },
    eventId,
    revision,
    workId,
    onDismiss,
    fromToday,
  } = props;
  const onDenied = useRef(recheck);
  useEffect(() => {
    onDenied.current = recheck;
  }, [recheck]);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<{ event: EventRecord; team: Staff[]; work?: Work } | "failed" | "stale">();
  useEffect(() => {
    let current = true;
    setData(undefined);
    Promise.all([getEvent(client, eventId), listActiveStaff(client)])
      .then(([event, team]) => {
        if (!current) return;
        if (!event || !team.length) onDenied.current();
        const work = event?.follow_ups.find((f) => f.id === workId && !f.completed_at);
        if (
          !event ||
          !["new_inquiry", "quote_sent"].includes(event.stage) ||
          (workId && !work) ||
          (!attempt && event.revision !== revision)
        ) {
          setData("stale");
        } else setData({ event, team, work });
      })
      .catch((error) => {
        if (!current) return;
        if (["42501", "PGRST301", "PGRST303"].includes(error?.code)) onDenied.current();
        setData("failed");
      });
    return () => {
      current = false;
    };
  }, [client, eventId, workId, revision, attempt]);

  const reload = () => setAttempt((value) => value + 1);
  if (data && typeof data === "object") return <Form {...props} {...data} reload={reload} />;
  return (
    <BottomSheet title="Follow-up" open onDismiss={onDismiss}>
      {!data ? (
        <p role="status">Loading follow-up…</p>
      ) : (
        <>
          <p role="alert">
            {data === "stale"
              ? "This event has changed. Check the latest next steps."
              : "Couldn’t load the follow-up."}
          </p>
          {data === "stale" && fromToday ? (
            <Link className={s.link} href={"/crm/event?id=" + eventId + "&from=today"}>
              Open event
            </Link>
          ) : (
            <Button onClick={reload}>Try again</Button>
          )}
        </>
      )}
    </BottomSheet>
  );
}

function Form({
  session,
  fromToday,
  event,
  team,
  work,
  onDismiss,
  onSaved,
  reload,
}: Props & { event: EventRecord; team: Staff[]; work?: Work; reload: () => void }) {
  const [initial] = useState(() => initialDraft(event, session.staff.id, work, new Date()));
  const [draft, setDraft] = useState(initial);
  const [replacing, setReplacing] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [retry, setRetry] = useState<FollowUpChange>();
  const [problem, setProblem] = useState<"invalid" | "stale" | "denied">();
  const today = india(new Date());
  const dates = [today.format("YYYY-MM-DD"), today.clone().add(1, "day").format("YYYY-MM-DD")];
  const [pick, setPick] = useState(!dates.includes(initial.date));
  const frozen = pending || !!retry || (!!problem && problem !== "invalid");
  const repLabel = repLabels(team);
  const recipient = event.contacts.find((c) => c.id === draft.recipient_contact_id);
  const last = event.follow_ups.filter((f) => !f.completed_at).length === 1;
  const changed = JSON.stringify(draft) !== JSON.stringify(initial);
  const canFinish = work && !replacing && !changed;
  const form = useRef<HTMLFormElement>(null);
  const dateField = useRef<HTMLInputElement>(null);

  function planNext() {
    setReplacing(true);
    setPick(false);
    setDraft({ ...initial, date: "", note: "" });
    form.current?.closest("dialog")?.scrollTo?.(0, 0);
  }
  async function submit(command: FollowUpChange) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(undefined);
    const result = await save(session, command);
    if (result === "saved") {
      onSaved();
      return;
    }
    busy.current = false;
    setPending(false);
    setRetry(result === "retry" ? command : undefined);
    if (result === "needs_follow_up") planNext();
    else if (result !== "retry") {
      setProblem(result);
      if (result === "denied") session.recheck();
    }
  }
  const base = () => ({ event_id: event.id, revision: event.revision, request_id: crypto.randomUUID() });
  function finish() {
    if (!work || !canFinish) return;
    if (last) planNext();
    else void submit({ ...base(), operation: "complete", work_id: work.id, item: null });
  }
  function persist() {
    if (retry) return void submit(retry);
    if (frozen) return;
    const item = reminder(draft, replacing ? undefined : work);
    if (!work) void submit({ ...base(), operation: "add", item });
    else if (replacing) void submit({ ...base(), operation: "complete", work_id: work.id, item });
    else if (changed) void submit({ ...base(), operation: "edit", work_id: work.id, item });
  }
  return (
    <BottomSheet
      title={replacing ? "Plan the next follow-up" : work ? "Follow-up" : "Add follow-up"}
      open
      pending={pending}
      onDismiss={onDismiss}
    >
      <form
        ref={form}
        className={s.form}
        onSubmit={(e) => {
          e.preventDefault();
          persist();
        }}
      >
        {replacing && (
          <p className={s.callout}>
            This is the last open step. Plan another before marking “{actionName(initial.action)}” complete.
          </p>
        )}
        <div className={s.context}>
          <span>{context(event.functions)}</span>
          {fromToday && (
            <Link
              className={s.link}
              href={"/crm/event?id=" + event.id + "&from=today"}
              onClick={(e) => {
                if (pending) e.preventDefault();
                else onDismiss();
              }}
            >
              Open event
            </Link>
          )}
        </div>
        <fieldset disabled={frozen} className={s.fields}>
          <SelectField
            required
            label="Who should we contact?"
            value={draft.recipient_contact_id}
            onChange={(e) => setDraft({ ...draft, recipient_contact_id: e.target.value })}
          >
            {event.contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {[
                  c.person.full_name,
                  c.relationship,
                  c.is_primary ? "Primary" : null,
                  event.contacts.some(
                    (other) => other.id !== c.id && other.person.full_name === c.person.full_name,
                  )
                    ? c.person.phone_e164
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </option>
            ))}
          </SelectField>
          {recipient && (
            <a className={s.link} href={"tel:" + recipient.person.phone_e164}>
              Call {recipient.person.full_name} · {recipient.person.phone_e164}
            </a>
          )}
          <SelectField
            required
            label="Who will follow up?"
            value={draft.assignee_staff_id}
            onChange={(e) => setDraft({ ...draft, assignee_staff_id: e.target.value })}
          >
            {team.map((member) => (
              <option key={member.id} value={member.id}>
                {repLabel(member.id)}
                {member.id === session.staff.id ? " (you)" : ""}
              </option>
            ))}
          </SelectField>
          <SegmentedControl
            label="What happens next?"
            options={actions}
            value={draft.action}
            onChange={(action) => setDraft({ ...draft, action })}
          />
          <SegmentedControl
            label="When?"
            options={
              [
                { value: "today", label: "Today" },
                { value: "tomorrow", label: "Tomorrow" },
                { value: "pick", label: "Pick date" },
              ] as const
            }
            value={
              !draft.date && !pick
                ? null
                : pick || !dates.includes(draft.date)
                  ? "pick"
                  : draft.date === dates[0]
                    ? "today"
                    : "tomorrow"
            }
            onChange={(day) => {
              setPick(day === "pick");
              if (day === "pick") {
                dateField.current?.focus();
                dateField.current?.showPicker?.();
              } else
                setDraft({
                  ...draft,
                  date: india(new Date())
                    .add(day === "today" ? 0 : 1, "day")
                    .format("YYYY-MM-DD"),
                });
            }}
          />
          <div className={s.when}>
            <TextField
              required
              ref={dateField}
              type="date"
              label="Reminder date"
              value={draft.date}
              onChange={(e) => {
                setPick(true);
                setDraft({ ...draft, date: e.target.value });
              }}
            />
            <TextField
              required
              type="time"
              label="Time (IST)"
              value={draft.time}
              onChange={(e) => setDraft({ ...draft, time: e.target.value })}
            />
          </div>
          <TextAreaField
            label="Note · Optional"
            rows={2}
            value={draft.note}
            onChange={(e) => setDraft({ ...draft, note: e.target.value })}
          />
        </fieldset>
        <div className={s.footer}>
          {retry && (
            <p role="alert">Couldn’t confirm the save. Retry the same change or close and check the event.</p>
          )}
          {problem === "invalid" && (
            <p role="alert">Check the contact, active rep and reminder date and time.</p>
          )}
          {problem === "denied" && <p role="alert">Check your staff access.</p>}
          {problem === "stale" ? (
            <>
              <p role="alert">The event changed. Your edits haven’t been applied.</p>
              <TextAction onClick={reload}>Discard edits and reload</TextAction>
            </>
          ) : retry ? (
            <Button type="submit" pending={pending}>
              Retry save
            </Button>
          ) : (
            <div className={s.actions}>
              {work && !replacing && (
                <Button tone="secondary" onClick={finish} disabled={frozen || !canFinish}>
                  Mark complete
                </Button>
              )}
              <Button
                type="submit"
                disabled={frozen || !!canFinish || !draft.date || !draft.time}
                pending={pending}
              >
                {replacing ? "Complete and schedule" : work ? "Save changes" : "Add follow-up"}
              </Button>
            </div>
          )}
          {pending && <FormHint>Saving…</FormHint>}
        </div>
      </form>
    </BottomSheet>
  );
}
