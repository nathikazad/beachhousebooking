import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CurrentAssignment, recipientLabels, type Assignment } from "./Assignment";
import { eventStaff } from "../intake/Review";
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
import { belongsOnToday, india } from "../../../utils/lib/crm/today";
import { isOpenStage, type FollowUpChange } from "../../../utils/lib/crm/contracts";
import {
  actions,
  actionName,
  context,
  initialDraft,
  reminder,
  type Session,
  type Staff,
  type Work,
} from "./model";
import { saveFollowUp } from "../saveAssignment";
import s from "./work.module.css";

export type EditingState = "closed" | "open" | "dirty" | "pending";
export type SavedFollowUp = { command: FollowUpChange; revision: number };

type Props = {
  session: Session;
  eventId: string;
  revision: number;
  latestRevision: number | undefined;
  workId?: string;
  fromToday?: boolean;
  onDismiss: () => void;
  onSaved: (receipt: SavedFollowUp) => void;
  onEditingChange?: (state: EditingState) => void;
  onStale: () => void;
};

type Loaded = { event: EventRecord; team: Staff[]; work?: Work };

export function Editor(props: Props) {
  const {
    session: { client, recheck, staff },
    eventId,
    revision,
    workId,
    onDismiss,
    onEditingChange,
    onStale,
    fromToday,
  } = props;
  const onDenied = useRef(recheck);
  useEffect(() => {
    onDenied.current = recheck;
  }, [recheck]);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<Loaded | "failed" | "stale">();
  const [replacing, setReplacing] = useState(false);
  const checked = useRef(false);
  const [pending, setPending] = useState(false);
  const loading = !data || typeof data === "string";
  useLayoutEffect(() => {
    if (loading) onEditingChange?.("open");
  }, [loading, onEditingChange]);

  useEffect(() => {
    let current = true;
    setData(undefined);
    setReplacing(false);
    Promise.all([getEvent(client, eventId), listActiveStaff(client)])
      .then(([event, team]) => {
        if (!current) return;
        if (!event || !team.length) onDenied.current();
        const work = event?.follow_ups.find((f) => f.id === workId && !f.completed_at);
        if (
          !event ||
          !isOpenStage(event.stage) ||
          (workId && !work) ||
          (fromToday && !belongsOnToday(work, staff.id, new Date())) ||
          (!attempt && event.revision !== revision)
        ) {
          setData("stale");
        } else if (!team.length) setData("failed");
        else setData({ event, team, work });
      })
      .catch((error) => {
        if (!current) return;
        if (["42501", "PGRST301", "PGRST303"].includes(error?.code)) onDenied.current();
        setData("failed");
      });
    return () => {
      current = false;
    };
  }, [client, eventId, workId, revision, attempt, fromToday, staff.id]);

  const reload = () => setAttempt((value) => value + 1);
  const title = replacing ? "Plan the next follow-up" : workId ? "Follow-up" : "Add follow-up";
  return (
    <BottomSheet
      title={title}
      open
      pending={pending}
      onDismiss={() => (checked.current ? onStale() : onDismiss())}
    >
      <div data-assignment="">
        {!data ? (
          <p role="status">Loading follow-up…</p>
        ) : data === "failed" ? (
          <>
            <p role="alert">Couldn’t load the follow-up.</p>
            <Button onClick={reload}>Try again</Button>
          </>
        ) : data === "stale" ? (
          <>
            <p role="alert">This event has changed. Check the latest next steps.</p>
            <Button onClick={onStale}>{fromToday ? "Refresh Today" : "Refresh event"}</Button>
            {fromToday && (
              <Link className={s.link} href={"/crm/event?id=" + eventId + "&from=today"}>
                Open event
              </Link>
            )}
          </>
        ) : (
          <Form
            {...props}
            {...data}
            reload={reload}
            onProblem={() => {
              checked.current = true;
            }}
            onReview={setData}
            replacing={replacing}
            onReplace={() => setReplacing(true)}
            pending={pending}
            setPending={setPending}
          />
        )}
      </div>
    </BottomSheet>
  );
}

type FormProps = Pick<
  Props,
  "session" | "fromToday" | "latestRevision" | "onDismiss" | "onSaved" | "onEditingChange"
> &
  Loaded & {
    reload: () => void;
    onProblem: () => void;
    onReview: (data: Loaded) => void;
    replacing: boolean;
    onReplace: () => void;
    pending: boolean;
    setPending: (pending: boolean) => void;
  };

function Form({
  session,
  fromToday,
  latestRevision,
  event,
  team,
  work,
  onDismiss,
  onSaved,
  onEditingChange,
  reload,
  onProblem,
  onReview,
  replacing,
  onReplace,
  pending,
  setPending,
}: FormProps) {
  const [initial, setInitial] = useState(() => initialDraft(event, session.staff.id, work, new Date()));
  const [draft, setDraft] = useState(initial);
  const busy = useRef(false);
  const [retry, setRetry] = useState<FollowUpChange>();
  const [problem, setProblem] = useState<"invalid" | "stale" | "denied" | "unverified">();
  const today = india(new Date());
  const dates = [today.format("YYYY-MM-DD"), today.clone().add(1, "day").format("YYYY-MM-DD")];
  const [pick, setPick] = useState(!dates.includes(initial.date));
  const frozen = pending || !!retry || (!!problem && problem !== "invalid");
  const contactLabel = recipientLabels(event);
  const repLabel = eventStaff(event, team);
  const recipient = event.contacts.find((c) => c.id === draft.recipient_contact_id);
  // Keep edits on their opening revision, but never offer the phone number from a superseded record.
  const safeToCall =
    !pending && !problem && !retry && latestRevision !== undefined && latestRevision <= event.revision;
  const last = event.follow_ups.filter((f) => !f.completed_at).length === 1;
  const changed = JSON.stringify(draft) !== JSON.stringify(initial);
  const dirty = changed || replacing;
  const canFinish = work && !dirty;
  const state = pending ? "pending" : dirty || retry ? "dirty" : "open";
  useLayoutEffect(() => {
    onEditingChange?.(state);
  }, [onEditingChange, state]);
  useEffect(() => {
    if (!fromToday || state === "open") return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [fromToday, state]);
  const form = useRef<HTMLFormElement>(null);
  const dateField = useRef<HTMLInputElement>(null);

  const validRep = team.some((member) => member.id === draft.assignee_staff_id);
  const [reviewed, setReviewed] = useState(false);

  function review(current: Assignment) {
    const latest = current.event.follow_ups.find((row) => row.id === work?.id);
    if (work && (!latest || latest.completed_at)) return;
    const baseline = initialDraft(current.event, session.staff.id, latest, new Date());
    // Carry only fields the editor actually changed. Date and time form a single instant.
    const ownTime = initial.date !== draft.date || initial.time !== draft.time;
    // An add or replacement is a new reminder, independent of the old step's fields.
    const merged = !work || replacing ? draft : {
      ...baseline,
      ...(ownTime && { date: draft.date, time: draft.time }),
      ...(initial.action !== draft.action && { action: draft.action }),
      ...(initial.note !== draft.note && { note: draft.note }),
      ...(initial.assignee_staff_id !== draft.assignee_staff_id && {
        assignee_staff_id: draft.assignee_staff_id,
      }),
      ...(initial.recipient_contact_id !== draft.recipient_contact_id && {
        recipient_contact_id: draft.recipient_contact_id,
      }),
    };
    onReview({ ...current, work: latest });
    setInitial(baseline);
    setDraft(merged);
    setPick(!dates.includes(merged.date));
    setProblem(undefined);
    setReviewed(true);
    form.current?.closest("dialog")?.scrollTo?.(0, 0);
  }

  function planNext() {
    onReplace();
    setPick(false);
    setDraft({ ...initial, date: "", note: "" });
    form.current?.closest("dialog")?.scrollTo?.(0, 0);
  }
  async function submit(command: FollowUpChange) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(undefined);
    const result = await saveFollowUp(session, command);
    if (typeof result === "object") {
      onSaved({ command, revision: result.revision });
      return;
    }
    busy.current = false;
    setPending(false);
    setRetry(result === "retry" ? command : undefined);
    if (result !== "needs_follow_up") onProblem();
    if (result === "needs_follow_up") planNext();
    else if (result !== "retry") setProblem(result);
  }
  const base = () => ({ event_id: event.id, revision: event.revision, request_id: crypto.randomUUID() });
  function finish() {
    if (!work || !canFinish) return;
    if (last) planNext();
    else void submit({ ...base(), operation: "complete", work_id: work.id, item: null });
  }
  function persist() {
    if (retry) return void submit(retry);
    if (frozen || !validRep || !recipient) return;
    const item = reminder(draft, replacing ? undefined : work);
    if (!work) void submit({ ...base(), operation: "add", item });
    else if (replacing) void submit({ ...base(), operation: "complete", work_id: work.id, item });
    else if (changed) void submit({ ...base(), operation: "edit", work_id: work.id, item });
  }
  return (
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
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              if (pending || (state === "dirty" && !window.confirm("Discard your edits and open the event?"))) {
                e.preventDefault();
                return;
              }
              onDismiss();
            }}
          >
            Open event
          </Link>
        )}
      </div>
      {work && !replacing && (
        <p className={s.callout}>
          {reviewed ? "Review your edits against the latest details before saving. " : ""}
          Only this follow-up changes. The event owner stays the same.
        </p>
      )}
      <fieldset disabled={frozen} className={s.fields}>
        <SelectField
          required
          label="Who should we contact?"
          value={draft.recipient_contact_id}
          onChange={(e) => setDraft({ ...draft, recipient_contact_id: e.target.value })}
        >
          {!recipient && (
            <option disabled value={draft.recipient_contact_id}>
              Contact removed · Choose another
            </option>
          )}
          {event.contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {[contactLabel(c.id), c.relationship, c.is_primary ? "Primary" : null]
                .filter(Boolean)
                .join(" · ")}
            </option>
          ))}
        </SelectField>
        {recipient && safeToCall && (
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
          {!validRep && (
            <option disabled value={draft.assignee_staff_id}>
              Unavailable rep · Choose another
            </option>
          )}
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
      {!pending && (retry || problem) && (
        <CurrentAssignment
          session={session}
          eventId={event.id}
          workId={work?.id}
          fromToday={fromToday}
          focus={problem !== "invalid"}
          unverified={problem === "unverified"}
          onReview={retry ? undefined : review}
        />
      )}
      <div className={s.footer}>
        {retry && (
          <p role="alert">Couldn’t confirm the save. Retry the same change or close and check the event.</p>
        )}
        {problem === "invalid" && (
          <p role="alert">Check the contact, active rep and reminder date and time.</p>
        )}
        {(problem === "denied" || problem === "unverified") && (
          <p role="alert">The save was denied. Review the current assignment before trying again.</p>
        )}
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
              disabled={frozen || !!canFinish || !validRep || !recipient || !draft.date || !draft.time}
              pending={pending}
            >
              {replacing ? "Complete and schedule" : work ? "Save changes" : "Add follow-up"}
            </Button>
          </div>
        )}
        {pending && <FormHint>Saving…</FormHint>}
      </div>
    </form>
  );
}
