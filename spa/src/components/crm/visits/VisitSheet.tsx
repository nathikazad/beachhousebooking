import React, { useRef, useState } from "react";
import type { Appointment, AppointmentCommand } from "../../../utils/lib/crm/appointments";
import {
  submitVisit,
  visitFields,
  visitInstant,
  type VisitCommand,
} from "../../../utils/lib/crm/visits";
import { useCrmSession } from "../session";
import { BottomSheet, Button, DateTimeRow, TextAction, TextField } from "../ui";
import s from "./visits.module.css";

export type VisitMode = { kind: "log" | "schedule" } | { kind: "edit" | "complete"; plan: Appointment };
const titles = {
  log: "Log a visit",
  schedule: "Schedule a visit",
  edit: "Edit visit",
  complete: "Complete visit",
};
const actions = { ...titles, edit: "Save changes", complete: "Mark complete" };

function initialFields(mode: VisitMode) {
  if (mode.kind === "edit")
    return visitFields(new Date(mode.plan.scheduled_at));
  const when = new Date(Date.now() + (mode.kind === "schedule" ? 3600000 : 0));
  return visitFields(when);
}

function createCommand(
  request_id: string,
  event_id: string,
  mode: VisitMode,
  instant: string,
): VisitCommand | AppointmentCommand {
  // Visits and plans record only their time. Saving a plan clears any old note.
  const base = { event_id, request_id, note: null };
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
  const planning = mode.kind === "schedule" || mode.kind === "edit";
  const [fields, setFields] = useState(() => {
    const previous = retry?.command;
    // Only the opaque key survives a reload. Never silently move the plan to now + 1h.
    if (retry && !previous && mode.kind === "schedule") return { date: "", time: "" };
    if (!previous || !("scheduled_at" in previous || "visited_at" in previous)) return initialFields(mode);
    const time = "scheduled_at" in previous ? previous.scheduled_at : previous.visited_at;
    return visitFields(new Date(time));
  });
  const submitted = retry?.command;
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const disabled = pending || !!submitted || conflict;
  function change(key: keyof typeof fields, value: string) {
    setError("");
    setFields({ ...fields, [key]: value });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy.current || conflict) return;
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
    await send(submitted ?? createCommand(retry?.id ?? crypto.randomUUID(), eventId, mode, instant));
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
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
        <Button type="submit" pending={pending} disabled={conflict}>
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
