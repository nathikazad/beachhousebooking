import React, { useCallback, useEffect, useRef, useState } from "react";
import { FiEdit2 } from "react-icons/fi";
import { assertCurrentStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import {
  readVisits,
  submitVisit,
  VISIT_NOTE_LIMIT,
  visitFields,
  visitIndicator,
  visitInstant,
  visitTime,
  type Visit,
  type VisitCommand,
} from "../../../utils/lib/crm/visits";
import { staffLabel } from "../../../utils/lib/crm/workspace";
import { useCrmSession } from "../session";
import { BottomSheet, Button, ReviewSection, TextAction, TextAreaField, TextField, Toast } from "../ui";
import { useRead } from "../useRead";
import s from "./visits.module.css";

type VisitEvent = Pick<EventRecord, "id" | "revision">;

// Overview and history share a single read, including after a refresh failure.
export function useVisitHistory(event: VisitEvent) {
  const { client, listVersion, staff } = useCrmSession();
  const load = useCallback(
    async (signal: AbortSignal) => {
      const visits = await readVisits(client, event.id, signal);
      signal.throwIfAborted();
      await assertCurrentStaff(client, staff.id);
      return { visits };
    },
    [client, event.id, staff.id],
  );
  const { result, reload } = useRead(load, listVersion + ":" + event.revision);
  const visits = result && "data" in result ? result.data.visits : undefined;
  return {
    visits,
    reload,
    failed: !!result && "failed" in result,
    indicator: visitIndicator(visits?.length),
  };
}

type Props = {
  event: VisitEvent;
  history: ReturnType<typeof useVisitHistory>;
  onChanged: (committed: boolean) => void;
  onUnresolved?: (value: boolean) => void;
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
type Retry = { id: string; command?: VisitCommand };
function restoreRetry(scope: string): Retry | undefined {
  try {
    const id = sessionStorage.getItem(scope);
    if (id) return { id };
  } catch {
    // Tab storage can be disabled. The in-memory command still survives dismissal.
  }
}

function VisitHistory({
  event,
  history,
  onChanged,
  onUnresolved,
  disabled,
  scope,
}: Props & { scope: string }) {
  const { staff } = useCrmSession();
  const [retry, setRetry] = useState(() => restoreRetry(scope));
  const { visits, reload, failed } = history;
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const remember = useCallback(
    (next?: Retry) => {
      setRetry(next);
      try {
        if (next) sessionStorage.setItem(scope, next.id);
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
    if (!open && retry && visits?.some((v) => v.recorded_by === staff.id && v.request_id === retry.id)) {
      remember();
      setSaved(true);
    }
  }, [open, retry, visits, staff.id, remember]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 3000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  return (
    <ReviewSection title={visits ? "Site visits · " + visits.length + " completed" : "Site visits"}>
      {!visits && !failed && <p role="status">Loading visits…</p>}
      {failed && (
        <div role="alert">
          Couldn’t load visits. <TextAction onClick={reload}>Try again</TextAction>
        </div>
      )}
      {visits?.length === 0 && <p className={s.muted}>No completed visits yet.</p>}
      {visits?.map((visit) => <SiteVisit key={visit.id} visit={visit} />)}
      {retry && !open && (
        <p role="status">The last visit may already be saved. Retry it to avoid logging it twice.</p>
      )}
      <div className={s.actions}>
        <Button
          disabled={disabled || (!!retry && !visits)}
          onClick={() => {
            setSaved(false);
            setOpen(true);
          }}
        >
          <FiEdit2 aria-hidden /> {retry ? "Retry visit" : "Log a visit"}
        </Button>
        {retry && visits && (
          <TextAction
            disabled={disabled}
            onClick={() => {
              if (!window.confirm("The previous visit may still be saved. Log a different visit?")) return;
              remember();
              setOpen(true);
            }}
          >
            Log a separate visit
          </TextAction>
        )}
      </div>
      {open && (
        <LogVisitSheet
          eventId={event.id}
          retry={retry}
          remember={remember}
          onClose={(outcome) => {
            setOpen(false);
            if (outcome === "saved") setSaved(true);
            if (outcome === "refresh") reload();
            if (outcome !== "cancel") onChanged(outcome === "saved");
          }}
        />
      )}
      <Toast message={saved ? "Visit logged" : null} />
    </ReviewSection>
  );
}

function SiteVisit({ visit }: { visit: Visit }) {
  return (
    <div className={s.row}>
      <span className={s.number} aria-label={"Site visit " + visit.number}>
        {visit.number}
      </span>
      <div>
        <div className={s.meta}>
          <time dateTime={visit.visited_at}>{visitTime(visit.visited_at, new Date())}</time>
          <span>Logged by {staffLabel(visit.recorder.display_name)}</span>
        </div>
        {visit.note && <p>{visit.note}</p>}
      </div>
    </div>
  );
}

function LogVisitSheet({
  eventId,
  retry,
  remember,
  onClose,
}: {
  eventId: string;
  retry?: Retry;
  remember: (next?: Retry) => void;
  onClose: (outcome: "saved" | "cancel" | "refresh") => void;
}) {
  const { client, staff, recheck } = useCrmSession();
  const [fields, setFields] = useState(() => ({
    ...visitFields(retry?.command ? new Date(retry.command.visited_at) : new Date()),
    note: retry?.command?.note ?? "",
  }));
  const submitted = retry?.command;
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const disabled = pending || !!submitted;
  function change(key: keyof typeof fields, value: string) {
    setError("");
    setFields({ ...fields, [key]: value });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current || conflict) return;
    const visited_at = visitInstant(fields.date, fields.time);
    if (!submitted && Date.parse(visited_at) > Date.now()) {
      setError("That time is in the future. Choose Schedule a visit instead.");
      return;
    }
    if (fields.note.includes("\u0000") || fields.note.length > VISIT_NOTE_LIMIT) {
      setError("Check the note for invalid characters or shorten it to 2,000 characters.");
      return;
    }
    const command = submitted ?? {
      request_id: retry?.id ?? crypto.randomUUID(),
      event_id: eventId,
      visited_at,
      note: fields.note.trim() || null,
    };
    busy.current = true;
    setPending(true);
    setError("");
    // A lost response may hide a committed visit. Only replay that exact command.
    remember({ id: command.request_id, command });
    try {
      const result = await submitVisit(client, staff.auth_user_id, command).catch(() => "uncertain");
      if (result === "saved") {
        remember();
        return onClose("saved");
      }
      if (result === "denied") {
        void recheck();
        setError("Check your staff access before trying again.");
      } else if (result === "invalid") {
        remember(retry ? { id: retry.id } : undefined);
        setError(
          "Check your device clock and the visit time in India. Use Schedule a visit for future visits.",
        );
      } else if (result === "conflict") {
        setConflict(true);
        setError("This record changed. Close and check the visit history.");
      } else {
        setError("Couldn’t confirm the save. Retry this visit or close to check the history.");
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <BottomSheet
      title="Log a visit"
      open
      pending={pending}
      onDismiss={() => onClose(submitted ? "refresh" : "cancel")}
    >
      <form data-visit="" onSubmit={save} className={s.form}>
        {retry && !submitted && (
          <p>
            Re-enter the previous visit. This retry uses the same ID even if the first save is still in
            progress.
          </p>
        )}
        <div className={s.when}>
          <TextField
            label="Visit date"
            type="date"
            required
            value={fields.date}
            disabled={disabled}
            onChange={(e) => change("date", e.target.value)}
          />
          <TextField
            label="Visit time"
            type="time"
            required
            value={fields.time}
            disabled={disabled}
            onChange={(e) => change("time", e.target.value)}
          />
        </div>
        <TextAreaField
          label="Notes · Optional"
          maxLength={VISIT_NOTE_LIMIT}
          rows={2}
          placeholder="Add a note…"
          value={fields.note}
          disabled={disabled}
          onChange={(e) => change("note", e.target.value)}
        />
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <Button type="submit" pending={pending} disabled={conflict}>
          {pending ? "Saving…" : retry ? "Retry visit" : "Log a visit"}
        </Button>
      </form>
    </BottomSheet>
  );
}
