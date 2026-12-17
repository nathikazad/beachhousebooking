import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CurrentAssignment, type Assignment } from "./Assignment";
import { FollowUpFields } from "./FollowUpFields";
import Link from "next/link";
import {
  BottomSheet,
  Button,
  FormHint,
  TextAction,
} from "../ui";
import { getEvent, listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { belongsOnToday } from "../../../utils/lib/crm/today";
import { isOpenStage, type FollowUpChange } from "../../../utils/lib/crm/contracts";
import {
  actionName,
  context,
  initialDraft,
  reminder,
  type Session,
  type Staff,
  type Work,
} from "./model";
import { saveFollowUp } from "../saveAssignment";
import { ModalVisibility } from "../ui/feedback";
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
  const frozen = pending || !!retry || (!!problem && problem !== "invalid");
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
  const instruction = useRef<HTMLParagraphElement>(null);
  const visible = React.useContext(ModalVisibility);
  const focusPlan = useRef(false);
  function scrollToTop() {
    const sheet = form.current?.closest("dialog");
    if (sheet) sheet.scrollTop = 0;
  }
  useLayoutEffect(() => {
    // A server-required replacement can arrive while staff access is being rechecked.
    if (!visible || !focusPlan.current || !instruction.current) return;
    focusPlan.current = false;
    scrollToTop();
    instruction.current.focus({ preventScroll: true });
  }, [replacing, visible]);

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
    setProblem(undefined);
    setReviewed(true);
    scrollToTop();
  }

  function planNext() {
    focusPlan.current = true;
    onReplace();
    setDraft({ ...initial, date: "", note: "" });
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
        <p ref={instruction} tabIndex={-1} data-sheet-instruction="" className={s.callout}>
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
      <FollowUpFields
        key={event.revision + (replacing ? "-replacement" : "-current")}
        event={event}
        team={team}
        staffId={session.staff.id}
        showCallLink={safeToCall}
        draft={draft}
        onDraft={setDraft}
        disabled={frozen}
      />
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
      <div className={s.footer} data-sheet-actions="">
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
