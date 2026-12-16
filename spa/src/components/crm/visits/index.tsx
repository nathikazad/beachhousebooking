import React, { useCallback, useEffect, useRef, useState } from "react";
import { FiEdit2 } from "react-icons/fi";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import {
  readVisits,
  submitVisit,
  visitFields,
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

type Props = { event: Pick<EventRecord, "id" | "revision">; onChanged: () => void | Promise<void> };

export function SiteVisits(props: Props) {
  return <VisitHistory key={props.event.id} {...props} />;
}

function VisitHistory({ event, onChanged }: Props) {
  const { client, listVersion } = useCrmSession();
  const load = useCallback(() => readVisits(client, event.id), [client, event.id]);
  const { result, reload } = useRead(load, event.revision + listVersion);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const visits = result && "data" in result ? result.data : undefined;
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 3000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  async function refresh() {
    setRefreshFailed(false);
    reload();
    try {
      await onChanged();
    } catch {
      setRefreshFailed(true);
    }
  }

  return (
    <ReviewSection title={visits ? "Site visits · " + visits.length + " completed" : "Site visits"}>
      {!result && <p role="status">Loading visits…</p>}
      {result && "failed" in result && (
        <div role="alert">
          Couldn’t load visits. <TextAction onClick={reload}>Try again</TextAction>
        </div>
      )}
      {visits?.length === 0 && <p className={s.muted}>No completed visits yet.</p>}
      {visits?.map((visit) => <SiteVisit key={visit.id} visit={visit} />)}
      {refreshFailed && (
        <div role="alert">
          Couldn’t refresh this event. <TextAction onClick={refresh}>Refresh event</TextAction>
        </div>
      )}
      <div className={s.actions}>
        <Button
          onClick={() => {
            setSaved(false);
            setOpen(true);
          }}
        >
          <FiEdit2 aria-hidden /> Log a visit
        </Button>
      </div>
      {open && (
        <LogVisitSheet
          eventId={event.id}
          onClose={(outcome) => {
            setOpen(false);
            if (outcome === "saved") setSaved(true);
            if (outcome !== "cancel") void refresh();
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
  onClose,
}: {
  eventId: string;
  onClose: (outcome: "saved" | "cancel" | "refresh") => void;
}) {
  const { client, staff, recheck } = useCrmSession();
  const [fields, setFields] = useState(() => ({ ...visitFields(new Date()), note: "" }));
  const [submitted, setSubmitted] = useState<VisitCommand>();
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
    const command = submitted ?? {
      request_id: crypto.randomUUID(),
      event_id: eventId,
      visited_at,
      note: fields.note.trim() || null,
    };
    busy.current = true;
    setPending(true);
    setError("");
    // A lost response may hide a committed visit. Only replay that exact command.
    setSubmitted(command);
    try {
      const result = await submitVisit(client, staff.auth_user_id, command).catch(() => "uncertain");
      if (result === "saved") return onClose("saved");
      if (result === "denied") {
        void recheck();
        setError("Check your staff access before trying again.");
      } else if (result === "invalid") {
        setSubmitted(undefined);
        setError("Check the visit date and time in India. Use Schedule a visit for future visits.");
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
      <form onSubmit={save} className={s.form}>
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
          {pending ? "Saving…" : submitted ? "Retry visit" : "Log a visit"}
        </Button>
      </form>
    </BottomSheet>
  );
}
