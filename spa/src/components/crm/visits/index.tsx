import { workOpen } from "../../../utils/lib/crm/contracts";
import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { FiEdit2, FiCalendar, FiTrash2 } from "react-icons/fi";
import { assertCurrentStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import {
  changedVisitRevision,
  deleteVisit,
  readVisits,
  visitIndicator,
  visitTime,
  type Visit,
} from "../../../utils/lib/crm/visits";
import { readAppointments } from "../../../utils/lib/crm/appointments";
import { AppointmentCard } from "./AppointmentCard";
import { VisitSheet, type Retry, type VisitMode } from "./VisitSheet";
import { staffLabel } from "../../../utils/lib/crm/workspace";
import { useCrmSession } from "../session";
import { Button, ReviewSection, TextAction, Toast } from "../ui";
import { ModalVisibility } from "../ui/feedback";
import { focusInset } from "../ui/revealFocus";
import { useRead } from "../useRead";
import s from "./visits.module.css";
import { Skelly } from "use-skelly/react";

type VisitEvent = Pick<EventRecord, "id" | "revision" | "stage" | "fully_confirmed">;

// Overview and history share a single read, including after a refresh failure.
export function useVisitHistory(event: VisitEvent) {
  const { client, listVersion, staff } = useCrmSession();
  const load = useCallback(
    async (signal: AbortSignal) => {
      let revision = event.revision;
      // Concurrent completion must never show both the plan and its actual, or neither.
      for (let attempt = 0; attempt < 3; attempt++) {
        const [visits, plans] = await Promise.all([
          readVisits(client, event.id, signal),
          readAppointments(client, event.id, signal),
        ]);
        signal.throwIfAborted();
        const changed = await changedVisitRevision(client, event.id, revision, signal);
        if (changed === null) {
          await assertCurrentStaff(client, staff.id);
          return { visits, plans };
        }
        revision = changed;
      }
      throw new Error("Visits changed during refresh");
    },
    [client, event.id, event.revision, staff.id],
  );
  const { result, reload } = useRead(load, listVersion + ":" + event.revision);
  const data = result && "data" in result ? result.data : undefined;
  const visits = data?.visits;
  const plans = data?.plans;
  return {
    visits,
    plans,
    reload,
    failed: !!result && "failed" in result,
    indicator: visitIndicator(visits?.length, !!plans?.length),
  };
}

type Props = {
  event: VisitEvent;
  history: ReturnType<typeof useVisitHistory>;
  appointmentId?: string;
  onChanged: (committed: boolean) => void;
  onUnresolved?: (value: boolean) => void;
  onEditingChange?: (open: boolean) => void;
  disabled?: boolean;
};

export function dismissVisitDialog() {
  const dialog = document.querySelector("dialog[open] form[data-visit]")?.closest("dialog");
  if (!dialog) return false;
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}

export function SiteVisits(props: Props) {
  const { staff } = useCrmSession();
  const scope = "crm-visit:" + staff.id + ":" + props.event.id;
  return <VisitHistory key={scope} scope={scope} {...props} />;
}

// Drafts stay inside the staff tree. Only an opaque retry ID survives reload.

function restoreRetry(scope: string): Retry | undefined {
  try {
    const id = sessionStorage.getItem(scope);
    if (id)
      return id.startsWith("schedule:")
        ? { id: id.slice(9), mode: { kind: "schedule" } }
        : { id, mode: { kind: "log" } };
  } catch {
    // Tab storage can be disabled. The in-memory command still survives dismissal.
  }
}

function VisitHistory({
  event,
  history,
  appointmentId,
  onChanged,
  onUnresolved,
  onEditingChange,
  disabled,
  scope,
}: Props & { scope: string }) {
  const { staff, client, recheck } = useCrmSession();
  const [retry, setRetry] = useState(() => restoreRetry(scope));
  const [openVisit, setOpenVisit] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const { visits, plans, reload, failed } = history;
  const [mode, setMode] = useState<VisitMode>();
  const [completedId, setCompletedId] = useState<string>();
  const canPlan = workOpen(event);
  const selected = canPlan && appointmentId ? plans?.find((plan) => plan.id === appointmentId) : undefined;
  const card = useRef<HTMLElement | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const revealed = useRef<string>();
  const visible = useContext(ModalVisibility);
  const selectedRef = useCallback((node: HTMLElement | null) => {
    // A new read replaces the card. A staff check also detaches the whole
    // private tree. Capture focus before either operation moves it to body.
    if (visible && !node && card.current === document.activeElement) revealed.current = undefined;
    card.current = node;
  }, [visible]);
  useEffect(() => {
    if (!appointmentId) {
      revealed.current = undefined;
      return;
    }
    if (!visible || mode || revealed.current === appointmentId) return;
    if (!plans && !failed) {
      // Respect a reader who moves elsewhere, even if that control later disappears.
      const cancel = () => { revealed.current = appointmentId; };
      document.addEventListener("focusin", cancel, { once: true });
      return () => document.removeEventListener("focusin", cancel);
    }
    const target = card.current ?? notice.current;
    if (!target?.isConnected) return;
    // A failed read can still be retried.
    if (!failed) revealed.current = appointmentId;
    if (document.activeElement !== document.body || target.closest("[hidden]")) return;
    target.focus({ preventScroll: true });
    // Keep an earlier appointment's actions out of the way. Only scroll
    // the details panel, leaving the event header and tabs in place.
    const panel = target.closest<HTMLElement>('[role="tabpanel"]');
    if (panel && document.activeElement === target) {
      panel.scrollTop += target.getBoundingClientRect().top - panel.getBoundingClientRect().top - focusInset;
    }
  }, [appointmentId, failed, mode, plans, visible]);
  async function removeVisit(visit: Visit) {
    if (deleting) return;
    if (!window.confirm(`Delete site visit ${visit.number}? It will be removed from this event.`)) return;
    setDeleting(true);
    setDeleteError("");
    setSaved(null);
    const command = { event_id: event.id, request_id: crypto.randomUUID(), visit_id: visit.id };
    const result = await deleteVisit(client, staff.auth_user_id, command).catch(() => "uncertain" as const);
    setDeleting(false);
    if (result === "saved") {
      setOpenVisit(undefined);
      setSaved("Visit deleted");
      onChanged(true);
    } else if (result === "denied") {
      void recheck();
      setDeleteError("Check your staff access before trying again.");
    } else {
      // A lost response may hide a committed delete. The refreshed list shows which.
      setOpenVisit(undefined);
      setDeleteError(
        result === "conflict"
          ? "This visit changed. Check the visit history."
          : "Couldn’t confirm the delete. Check the visit history, then try again.",
      );
      reload();
    }
  }
  function open(next: VisitMode) {
    setSaved(null);
    setMode(next);
  }
  const [saved, setSaved] = useState<string | null>(null);
  const remember = useCallback(
    (next?: Retry) => {
      setRetry(next);
      try {
        // Edits and completions already carry a durable occurrence ID and version.
        if (next?.mode.kind === "schedule") sessionStorage.setItem(scope, "schedule:" + next.id);
        else if (next?.mode.kind === "log") sessionStorage.setItem(scope, next.id);
        else sessionStorage.removeItem(scope);
      } catch {
        // The retry remains available in this screen.
      }
    },
    [scope],
  );

  useEffect(() => {
    onUnresolved?.(!!retry);
  }, [retry, onUnresolved]);

  useEffect(() => {
    onEditingChange?.(!!mode);
  }, [mode, onEditingChange]);

  useEffect(() => {
    if (
      !mode &&
      retry?.mode.kind === "log" &&
      visits?.some((v) => v.recorded_by === staff.id && v.request_id === retry.id)
    ) {
      remember();
      setSaved("Visit logged");
    }
  }, [mode, retry, visits, staff.id, remember]);

  // The refreshed list shows the outcome, so a delete alert needn't stay.
  useEffect(() => {
    if (!deleteError) return;
    const timer = window.setTimeout(() => setDeleteError(""), 6000);
    return () => window.clearTimeout(timer);
  }, [deleteError]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(null), 3000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  return (
    <ReviewSection title={visits ? "Site visits · " + visits.length + " completed" : "Site visits"}>
      {!visits && !failed && <Skelly preset="generic" rows={2} />}
      {failed && (
        <div ref={notice} role="alert" tabIndex={appointmentId ? -1 : undefined}>
          Couldn’t load visits. <TextAction onClick={reload}>Try again</TextAction>
        </div>
      )}
      {appointmentId && appointmentId !== completedId && plans && !selected && (
        <div ref={notice} className={s.unavailable} role="status" tabIndex={-1}>
          The selected visit is no longer scheduled for this event.
        </div>
      )}
      {canPlan &&
        plans?.map((plan) => (
          <AppointmentCard
            key={plan.id}
            plan={plan}
            selectedRef={plan === selected ? selectedRef : undefined}
            disabled={disabled || !!retry}
            onEdit={() => open({ kind: "edit", plan })}
            onComplete={() => open({ kind: "complete", plan })}
          />
        ))}
      {visits?.length === 0 && <p className={s.muted}>No completed visits yet.</p>}
      {visits?.map((visit) => (
        <SiteVisit
          key={visit.id}
          visit={visit}
          open={openVisit === visit.id}
          disabled={disabled || deleting || !!mode}
          reveal={(show) => setOpenVisit(show ? visit.id : undefined)}
          onDelete={() => void removeVisit(visit)}
        />
      ))}
      {deleteError && <p role="alert">{deleteError}</p>}
      {retry && !mode && (
        <p role="status">The last visit may already be saved. Retry it to avoid logging it twice.</p>
      )}
      <div className={s.actions}>
        {retry ? (
          <>
            <Button disabled={disabled || !visits} onClick={() => open(retry.mode)}>
              Retry visit
            </Button>
            {visits && (
              <TextAction
                disabled={disabled}
                onClick={() => {
                  if (!window.confirm("The previous visit may still be saved. Stop retrying it?")) return;
                  remember();
                  if (retry.mode.kind === "log") open({ kind: "log" });
                }}
              >
                {retry.mode.kind === "log" ? "Log a separate visit" : "Stop retrying"}
              </TextAction>
            )}
          </>
        ) : (
          <>
            {canPlan && (
              <Button tone="secondary" disabled={disabled} onClick={() => open({ kind: "schedule" })}>
                <FiCalendar aria-hidden /> Schedule a visit
              </Button>
            )}
            <Button
              tone={plans?.length ? "secondary" : "primary"}
              disabled={disabled}
              onClick={() => open({ kind: "log" })}
            >
              <FiEdit2 aria-hidden /> Log a visit
            </Button>
          </>
        )}
      </div>
      {mode && (
        <VisitSheet
          eventId={event.id}
          mode={mode}
          retry={retry}
          remember={remember}
          onClose={(outcome) => {
            setMode(undefined);
            // Normally the sheet restores its button. After a recheck the
            // opener may be gone, so fall back to the same visit if needed.
            if (outcome === "cancel" && "plan" in mode && mode.plan.id === appointmentId)
              revealed.current = undefined;
            if (outcome === "saved") {
              if (mode.kind === "complete" && mode.plan.id === appointmentId) setCompletedId(mode.plan.id);
              setSaved(
                {
                  log: "Visit logged",
                  schedule: "Visit scheduled",
                  edit: "Visit updated",
                  complete: "Visit completed",
                }[mode.kind],
              );
            }
            // Confirmed writes refresh through the event revision, including walk-ins.
            if (outcome === "refresh") reload();
            if (outcome !== "cancel") onChanged(outcome === "saved");
          }}
        />
      )}
      <Toast message={saved} />
    </ReviewSection>
  );
}

// Swipe left, or tap the visit, to reveal Delete. Tapping again hides it.
function SiteVisit({
  visit,
  open,
  disabled,
  reveal,
  onDelete,
}: {
  visit: Visit;
  open: boolean;
  disabled?: boolean;
  reveal: (open: boolean) => void;
  onDelete: () => void;
}) {
  const start = useRef<{ x: number; y: number }>();
  const swiped = useRef(false);
  const deleteId = "delete-visit-" + visit.id;
  return (
    <div className={s.swipe} data-open={open}>
      <button
        type="button"
        className={s.row}
        disabled={disabled}
        aria-expanded={open}
        aria-controls={open ? deleteId : undefined}
        onPointerDown={(e) => {
          swiped.current = false;
          start.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerCancel={() => (start.current = undefined)}
        onPointerUp={(e) => {
          const origin = start.current;
          start.current = undefined;
          if (!origin) return;
          const dx = e.clientX - origin.x;
          if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(e.clientY - origin.y)) {
            swiped.current = true;
            reveal(dx < 0);
          }
        }}
        onClick={(e) => {
          if (swiped.current && e.detail) {
            swiped.current = false;
            return;
          }
          reveal(!open);
        }}
      >
        <span className={s.number} aria-label={"Site visit " + visit.number}>
          {visit.number}
        </span>
        <span>
          <span className={s.meta}>
            <time dateTime={visit.visited_at}>{visitTime(visit.visited_at, new Date())}</time>
            <span>Logged by {staffLabel(visit.recorder.display_name)}</span>
          </span>
          {visit.note && <span className={s.note}>{visit.note}</span>}
        </span>
      </button>
      {open && (
        <button
          type="button"
          id={deleteId}
          className={s.remove}
          disabled={disabled}
          onClick={onDelete}
        >
          <FiTrash2 aria-hidden />
          Delete
        </button>
      )}
    </div>
  );
}
