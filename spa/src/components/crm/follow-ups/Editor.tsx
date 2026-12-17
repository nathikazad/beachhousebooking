import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { Modal, ModalVisibility, Toast, TextAction } from "../ui/feedback";
import { watchSheetFocus } from "../ui/sheetFocus";
import { TASK_LIMIT, hasProgressText, type FollowUpChange } from "../../../utils/lib/crm/contracts";
import { india } from "../../../utils/lib/crm/today";
import { CurrentAssignment, type Assignment } from "./Assignment";
import { saveFollowUp } from "../saveAssignment";
import type { Session } from "./model";
import { Schedule } from "./Schedule";
import s from "./reminders.module.css";

export type EditingState = "closed" | "open" | "dirty" | "pending";
export type SavedFollowUp = { command: FollowUpChange; revision: number; attemptedAt?: Date };
export type Task = { id: string; task: string; due_at: string };
export type Selection = { eventId: string; revision: number; work?: Task; automatic?: boolean };
function fields(work?: Task) {
  return {
    task: work?.task ?? "",
    instant: work?.due_at,
    date: work ? india(work.due_at).format("YYYY-MM-DD") : "",
    time: work ? india(work.due_at).format("HH:mm") : "",
  };
}

export function Editor({
  selection,
  session,
  fromToday,
  onDismiss,
  onSaved,
  onEditingChange,
}: {
  selection: Selection;
  session: Session;
  fromToday: boolean;
  onDismiss: (refresh: boolean) => void;
  onSaved: (result: SavedFollowUp) => void;
  onEditingChange?: (state: EditingState) => void;
}) {
  const { eventId, work } = selection;
  const [revision, setRevision] = useState(selection.revision);
  const [initial, setInitial] = useState(() => fields(work));
  const [draft, setDraft] = useState(initial);
  const [picking, setPicking] = useState(false);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState<FollowUpChange>();
  const [problem, setProblem] = useState<"invalid" | "denied" | "unverified" | "stale" | "previous">();
  const [reviewed, setReviewed] = useState(false);
  const [notice, setNotice] = useState(selection.automatic);
  const busy = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const visible = useContext(ModalVisibility);
  const router = useRouter();
  const swipe = useRef<number>();
  const changed = draft.task !== initial.task || draft.date !== initial.date || draft.time !== initial.time;
  const dirty = changed || !!retry;
  const state = pending ? "pending" : dirty ? "dirty" : "open";
  const frozen = pending || retry?.operation === "delete" || (!!problem && problem !== "invalid");
  const { date, time } = draft;
  const task = draft.task.trim();
  // Text-only edits preserve seconds and microseconds from older records.
  const due_at =
    initial.instant && date === initial.date && time === initial.time
      ? initial.instant
      : date + "T" + time + "+05:30";
  const [, refreshTime] = useState(0);
  const now = Date.now();
  const due = Date.parse(due_at);
  // An unchanged retry can retrieve a receipt even after its due time. A
  // revised draft keeps the key, so a previous commit blocks a second add.
  const replay = retry && (!retry.item || (retry.item.task === task && retry.item.due_at === due_at));
  const valid =
    hasProgressText(task) && task.length <= TASK_LIMIT && date && time && due > now && !picking && changed;
  useEffect(() => {
    if (!date || !time || due <= now) return;
    const timer = setTimeout(() => refreshTime((n) => n + 1), Math.min(due - now, 60000));
    return () => clearTimeout(timer);
  }, [date, time, due, now]);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => setNotice(false), 4200);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  useLayoutEffect(() => {
    onEditingChange?.(state);
  }, [state, onEditingChange]);
  useEffect(() => {
    const sheet = title.current?.closest("dialog");
    if (visible && sheet) return watchSheetFocus(sheet);
  }, [visible]);
  useEffect(() => {
    if (!fromToday) return;
    function warn(e: BeforeUnloadEvent) {
      if (state !== "open") {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", warn);
    router.beforePopState?.(({ as }) => {
      if (as === router.asPath) return true;
      history.forward();
      if (visible && !pending && (!dirty || window.confirm("Discard unsaved reminder changes?")))
        onDismiss(!!retry || !!problem || reviewed);
      return false;
    });
    return () => {
      window.removeEventListener("beforeunload", warn);
      router.beforePopState?.(() => true);
    };
  });
  function dismiss() {
    if (!busy.current) onDismiss(!!retry || !!problem || reviewed);
  }
  function review(current: Assignment) {
    const latest = current.event.follow_ups.find((row) => row.id === work?.id);
    if (work && (!latest || latest.completed_at)) return;
    const baseline = fields(latest);
    setDraft({
      ...baseline,
      ...(initial.task !== draft.task && { task: draft.task }),
      ...(initial.date !== date || initial.time !== time ? { date, time } : {}),
    });
    setInitial(baseline);
    setRevision(current.event.revision);
    setProblem(undefined);
    setReviewed(true);
    title.current?.focus();
  }
  async function save(command: FollowUpChange) {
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
    if (result !== "retry") setProblem(result);
  }
  const base = () => ({ event_id: eventId, revision, request_id: retry?.request_id ?? crypto.randomUUID() });
  const blocked =
    pending || (picking && retry?.operation !== "delete") || (!!problem && problem !== "invalid");
  function commit() {
    if (blocked) return;
    if (retry && replay) return void save(retry);
    if (!valid || due <= Date.now()) {
      refreshTime((n) => n + 1);
      return;
    }
    const item = { task, due_at };
    void save(
      work ? { ...base(), operation: "edit", work_id: work.id, item } : { ...base(), operation: "add", item },
    );
  }
  return (
    <Modal
      className={s.sheet}
      aria-labelledby="reminder-title"
      initialFocus={title}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.currentTarget === e.target) dismiss();
      }}
    >
      <div data-assignment="">
        <Toast message={notice ? "Event saved" : null} />
        <header
          onPointerDown={(e) => {
            if ((e.target as Element).closest("button")) return;
            swipe.current = e.clientY;
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerCancel={() => (swipe.current = undefined)}
          onPointerUp={(e) => {
            if (swipe.current !== undefined && e.clientY - swipe.current > 48) dismiss();
            swipe.current = undefined;
          }}
        >
          <button type="button" disabled={pending} onClick={dismiss}>
            Cancel
          </button>
          <h2 id="reminder-title" ref={title} tabIndex={-1}>
            {work ? "Edit reminder" : "New reminder"}
          </h2>
          <button type="button" onClick={commit} disabled={blocked || (!replay && !valid)}>
            {pending ? "Saving…" : replay ? "Retry" : work ? "Save" : "Add"}
          </button>
        </header>
        <fieldset disabled={frozen}>
          <label className={s.task}>
            <i />
            <textarea
              aria-label="Task"
              rows={1}
              maxLength={TASK_LIMIT}
              placeholder="What do you need to do?"
              value={draft.task}
              onChange={(e) => setDraft({ ...draft, task: e.target.value })}
            />
          </label>
          <Schedule
            date={date}
            time={time}
            onChange={(date, time) =>
              setDraft((current) => ({
                ...current,
                date,
                time: typeof time === "string" ? time : time(current.time),
              }))
            }
            onPicking={setPicking}
          />
        </fieldset>
        {task.length > TASK_LIMIT && (
          <p role="alert">Shorten the task to {TASK_LIMIT} characters before saving.</p>
        )}
        {date && time && due <= now && !replay && <p role="alert">Choose a future date and time (IST).</p>}
        {problem === "invalid" && <p role="alert">Check your task and future date and time.</p>}
        {retry && (
          <p role="alert">
            Couldn’t confirm the save.{" "}
            {replay
              ? "Retry to check the original change."
              : "Saving changes will check for an earlier save."}
          </p>
        )}
        {problem && problem !== "invalid" && (
          <>
            <p role="alert">
              {problem === "previous"
                ? "The earlier version was saved. Reload and edit that reminder to apply your latest changes."
                : problem === "stale"
                  ? "The event changed. Your edits haven’t been applied."
                  : "Check staff access to continue."}
            </p>
            <CurrentAssignment
              showReminders
              eventId={eventId}
              workId={work?.id}
              session={session}
              fromToday={fromToday}
              unverified={problem === "unverified"}
              onReview={problem === "previous" ? undefined : review}
            />
            <TextAction onClick={dismiss}>Discard edits and reload</TextAction>
          </>
        )}
        {reviewed && <p role="status">Review the latest details before saving.</p>}
        {work && (
          <button
            className={s.delete}
            disabled={frozen || !!retry}
            onClick={() => {
              if (!dirty || window.confirm("Discard edits and delete this reminder?"))
                void save({ ...base(), operation: "delete", work_id: work.id, item: null });
            }}
          >
            Delete reminder
          </button>
        )}
        {fromToday && (
          <Link
            className={s.open}
            href={"/crm/event?id=" + eventId + "&from=today"}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              if (pending || (dirty && !window.confirm("Discard your edits and open the event?")))
                e.preventDefault();
            }}
          >
            Open event
          </Link>
        )}
      </div>
    </Modal>
  );
}
