import React, { useRef, useState } from "react";
import type { Appointment, AppointmentCommand } from "../../../utils/lib/crm/appointments";
import {
  submitVisit,
  VISIT_NOTE_LIMIT,
  visitFields,
  visitInstant,
  type VisitCommand,
} from "../../../utils/lib/crm/visits";
import { useCrmSession } from "../session";
import { BottomSheet, Button, DateTimeRow, TextAction, TextAreaField, TextField } from "../ui";
import s from "./visits.module.css";

export type VisitMode = { kind: "log" | "schedule" } | { kind: "edit" | "complete"; plan: Appointment };
const titles = {
  log: "Log a visit",
  schedule: "Schedule a visit",
  edit: "Edit visit",
  complete: "Complete visit",
};
const actions = { ...titles, edit: "Save changes", complete: "Mark complete" };
const noteLimit = VISIT_NOTE_LIMIT.toLocaleString("en-IN");

function initialFields(mode: VisitMode) {
  if (mode.kind === "edit")
    return { ...visitFields(new Date(mode.plan.scheduled_at)), note: mode.plan.note ?? "" };
  const when = new Date(Date.now() + (mode.kind === "schedule" ? 3600000 : 0));
  return { ...visitFields(when), note: "" };
}

function createCommand(
  request_id: string,
  event_id: string,
  mode: VisitMode,
  instant: string,
  note: string,
): VisitCommand | AppointmentCommand {
  const base = { event_id, request_id, note: note.trim() || null };
  switch (mode.kind) {
    case "log":
      return { ...base, visited_at: instant };
    case "schedule":
      return { ...base, operation: "schedule", scheduled_at: instant };
    case "edit":
      return {
        ...base,
        operation: "edit",
        appointment_id: mode.plan.id,
        version: mode.plan.version,
        scheduled_at: instant,
      };
    case "complete":
      return {
        ...base,
        operation: "complete",
        appointment_id: mode.plan.id,
        version: mode.plan.version,
        visited_at: instant,
      };
  }
}

export type Retry = { id: string; mode: VisitMode; command?: VisitCommand | AppointmentCommand };
export function VisitSheet({
  mode,
  eventId,
  retry,
  remember,
  onClose,
}: {
  mode: VisitMode;
  eventId: string;
  retry?: Retry;
  remember: (next?: Retry) => void;
  onClose: (outcome: "saved" | "cancel" | "refresh") => void;
}) {
  const { client, staff, recheck } = useCrmSession();
  // Only a plan carries a note. A logged or completed visit records just its time.
  const planning = mode.kind === "schedule" || mode.kind === "edit";
  const [fields, setFields] = useState(() => {
    const previous = retry?.command;
    // Only the opaque key survives a reload. Never silently move the plan to now + 1h.
    if (retry && !previous && mode.kind === "schedule") return { date: "", time: "", note: "" };
    if (!previous || !("scheduled_at" in previous || "visited_at" in previous)) return initialFields(mode);
    const time = "scheduled_at" in previous ? previous.scheduled_at : previous.visited_at;
    return { ...visitFields(new Date(time)), note: previous.note ?? "" };
  });
  const submitted = retry?.command;
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const disabled = pending || !!submitted || conflict;
  // Native maxLength drops the end of a paste before we can validate the draft.
  const excess = fields.note.length - VISIT_NOTE_LIMIT;
  const tooLong = excess > 0;
  const count = `${fields.note.length.toLocaleString("en-IN")} of ${noteLimit} characters`;
  const [wasTooLong, setWasTooLong] = useState(false);
  function change(key: keyof typeof fields, value: string) {
    if (key === "note") setWasTooLong(tooLong);
    setError("");
    setFields({ ...fields, [key]: value });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current || conflict || (planning && tooLong)) return;
    const instant = visitInstant(fields.date, fields.time);
    if (!submitted) {
      const future = Date.parse(instant) > Date.now();
      if (planning && !future && !retry) return setError("Choose a future date and time in India.");
      if (!planning && future)
        return setError(
          mode.kind === "log"
            ? "That time is in the future. Choose Schedule a visit instead."
            : "Choose the actual visit time, now or earlier.",
        );
    }
    if (fields.note.includes("\u0000")) {
      setError("Check the note for invalid characters.");
      return;
    }
    const note = planning ? fields.note : "";
    await send(submitted ?? createCommand(retry?.id ?? crypto.randomUUID(), eventId, mode, instant, note));
  }

  async function remove() {
    if (busy.current || conflict || mode.kind !== "edit") return;
    if (!window.confirm("Delete this scheduled visit? It will be removed from Today and the event.")) return;
    const { id, version } = mode.plan;
    const request_id = crypto.randomUUID();
    await send({ operation: "delete", event_id: eventId, request_id, appointment_id: id, version, note: null });
  }

  async function send(command: VisitCommand | AppointmentCommand) {
    busy.current = true;
    setPending(true);
    setError("");
    // A lost response may hide a committed visit. Only replay that exact command.
    remember({ id: command.request_id, command, mode });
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
        remember(retry ? { id: retry.id, mode } : undefined);
        setError(
          "operation" in command && command.operation === "delete"
            ? "Couldn’t delete this visit. Close and check the visit history."
            : planning
            ? "Choose a future date and time in India."
            : "Check your device clock and the visit time in India. Use Schedule a visit for future visits.",
        );
      } else if (result === "conflict") {
        setConflict(true);
        if (mode.kind !== "log") remember();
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
      title={titles[mode.kind]}
      open
      pending={pending}
      onDismiss={() => onClose(submitted || conflict ? "refresh" : "cancel")}
    >
      <form data-visit="" onSubmit={save} className={s.form}>
        {retry && !submitted && (
          <p>
            Re-enter the previous visit. This retry uses the same ID even if the first save is still in
            progress.
          </p>
        )}
        <DateTimeRow>
          <TextField
            label={planning ? "Planned date" : "Visit date"}
            type="date"
            required
            value={fields.date}
            disabled={disabled}
            onChange={(e) => change("date", e.target.value)}
          />
          <TextField
            label={planning ? "Planned time" : "Visit time"}
            type="time"
            required
            value={fields.time}
            disabled={disabled}
            onChange={(e) => change("time", e.target.value)}
          />
        </DateTimeRow>
        {planning && (
          <div data-sheet-field="">
            <TextAreaField
              label="Notes · Optional"
              hint={count}
              error={tooLong ? `${count} · Remove ${excess.toLocaleString("en-IN")}` : undefined}
              rows={2}
              placeholder="Add a note…"
              value={fields.note}
              disabled={disabled}
              onChange={(e) => change("note", e.target.value)}
            />
            <span role="status" className="sr-only">
              {tooLong && `Over the ${noteLimit}-character limit. Shorten your note to save.`}
              {wasTooLong && !tooLong && "Your note is within the character limit."}
            </span>
          </div>
        )}
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <Button type="submit" pending={pending} disabled={conflict || (planning && tooLong)}>
          {pending ? "Saving…" : retry ? "Retry visit" : actions[mode.kind]}
        </Button>
        {mode.kind === "edit" && !submitted && (
          <TextAction danger disabled={disabled} onClick={() => void remove()}>
            Delete visit
          </TextAction>
        )}
      </form>
    </BottomSheet>
  );
}
