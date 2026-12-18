import React, { useEffect, useRef, useState } from "react";
import { getEvent, listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { eventStaff } from "../intake/Review";
import { isOpenStage } from "../../../utils/lib/crm/contracts";
import { belongsOnToday, india } from "../../../utils/lib/crm/today";
import { TextAction } from "../ui";
import { type Session, type Staff } from "./model";
import s from "./work.module.css";
import { Skelly } from "use-skelly/react";

export type Assignment = { event: EventRecord; team: Staff[] };

// A failed read must never replace the form, its draft or a pending retry key.
export function CurrentAssignment({
  session,
  eventId,
  workId,
  fromToday,
  focus = true,
  unverified = false,
  onReview,
  showReminders = false,
}: {
  session: Session;
  eventId: string;
  workId?: string;
  fromToday?: boolean;
  focus?: boolean;
  unverified?: boolean;
  onReview?: (current: Assignment) => void;
  showReminders?: boolean;
}) {
  const { client, recheck, listVersion } = session;
  const [attempt, retry] = useState(0);
  const [verified, setVerified] = useState(!unverified);
  const [latest, setLatest] = useState<Assignment | "failed">();
  useEffect(() => {
    if (!verified) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLatest(undefined);
    Promise.all([getEvent(client, eventId, signal), listActiveStaff(client)])
      .then(([event, team]) => {
        if (signal.aborted) return;
        if (!event || !team.length) {
          void recheck();
          setLatest("failed");
        } else setLatest({ event, team });
      })
      .catch((error) => {
        if (signal.aborted) return;
        if (["42501", "PGRST301", "PGRST303"].includes(error?.code)) void recheck();
        setLatest("failed");
      });
    return () => controller.abort();
  }, [attempt, client, eventId, listVersion, recheck, verified]);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (latest && focus) {
      feedback.current?.focus({ preventScroll: true });
      feedback.current?.scrollIntoView?.({ block: "center" });
    }
  }, [latest, focus]);
  if (!verified)
    return (
      <TextAction onClick={async () => setVerified(await recheck())}>Check staff access again</TextAction>
    );
  if (!latest) return <Skelly preset="generic" rows={2} />;
  if (latest === "failed")
    return (
      <div role="alert" ref={feedback} tabIndex={-1}>
        Current assignment unavailable. Your draft is still here.{" "}
        <TextAction onClick={() => retry((n) => n + 1)}>Check again</TextAction>
      </div>
    );
  const { event } = latest;
  const label = eventStaff(event, latest.team);
  const work = event.follow_ups.find((row) => row.id === workId);
  const open = isOpenStage(event.stage);
  const active = work && !work.completed_at && open;
  const stillMine = belongsOnToday(work, session.staff.id, new Date());
  return (
    <div className={s.callout} role="status" ref={feedback} tabIndex={-1}>
      <p>Current event owner · {label(event.owner_staff_id)}</p>
      {!workId &&
        showReminders &&
        open &&
        event.follow_ups
          .filter((f) => !f.completed_at)
          .map((f) => (
            <p key={f.id}>
              {f.task} · {india(f.due_at).format("D MMM YYYY · h:mm a")} IST
            </p>
          ))}
      {!open ? (
        <p>This event is closed.</p>
      ) : (
        workId &&
        (active ? (
          <p>
            Currently assigned to {label(work.assignee_staff_id)} · {work.task} ·{" "}
            {india(work.due_at).format("D MMM YYYY · h:mm a")} IST
          </p>
        ) : (
          <p>This reminder is no longer open.</p>
        ))
      )}
      {onReview && (!fromToday || stillMine) && open && (!workId || active) && (
        <TextAction onClick={() => onReview(latest)}>Review my edits</TextAction>
      )}
    </div>
  );
}

export function dismissAssignment() {
  const dialog = document.querySelector("dialog[open] [data-assignment]")?.closest("dialog");
  if (!dialog) return false;
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}
