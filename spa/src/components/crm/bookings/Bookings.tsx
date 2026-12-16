import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  bookingProblems,
  bookingStatus,
  type BookingCommand,
  type BookingList,
  type BookingProblem,
  type Preview,
  type Reservation,
} from "../../../utils/lib/crm/bookingLinks";
import { VENUES } from "../../../utils/lib/crm/functionChoices";
import { isOpenStage } from "../../../utils/lib/crm/contracts";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { functionDraft, scheduleLabel } from "../../../utils/lib/crm/functions";
import { handoffFunctions } from "../../../utils/lib/crm/handoff";
import { ReopenFields } from "./ReopenFields";
import { india } from "../../../utils/lib/crm/today";
import { initialDraft, reminder, type Session } from "../follow-ups/model";
import { useRead } from "../useRead";
import { BottomSheet, Button, CheckboxTile, FormHint, TextAction, TextField } from "../ui";
import { readLinks, request, RequestProblem } from "./request";
import s from "./bookings.module.css";

export function useBookingLinks(session: Session, event: EventRecord) {
  const { client, staff, listVersion, recheck } = session;
  // A fresh record can have the same revision after a change made in Booking.
  const load = useCallback(
    (signal: AbortSignal) =>
      readLinks({ client, staff, listVersion, recheck }, event.id, event.revision, signal),
    [client, staff, listVersion, recheck, event],
  );
  const { result } = useRead(load);
  return result && "data" in result ? result.data : result ? null : undefined;
}

function propertyName(property: string) {
  const key = (name: string) => name.replace(/\s+/g, "").toLowerCase();
  return (
    VENUES.find((name) => key(name) === key(property)) ?? (key(property) === "castle" ? "Castle" : property)
  );
}

function Details({ booking }: { booking: Reservation }) {
  const when = (value: string) => (value ? india(value).format("D MMM YYYY, h:mm a") : "Unknown");
  return (
    <>
      <strong>{bookingStatus(booking.status)}</strong>
      <p>
        {booking.name} · {booking.phone}
      </p>
      {booking.periods.map((period, i) => (
        <div key={i}>
          <p>{[period.name, ...(period.properties ?? []).map(propertyName)].filter(Boolean).join(" · ")}</p>
          <p>
            {when(period.start)} – {when(period.end)} IST
          </p>
        </div>
      ))}
    </>
  );
}

type Props = {
  event: EventRecord;
  session: Session;
  disabled: boolean;
  data?: BookingList | null;
  onChanged: (committed: boolean) => void;
};
type Sheet = { event: EventRecord; covered: string[]; mode: "link" | "reopen" };

export function dismissBookingDialog() {
  const dialog = document.querySelector("[data-crm-booking]")?.closest("dialog[open]");
  if (!dialog) return false;
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}

export function Bookings({ event, session, data, disabled, onChanged }: Props) {
  const [sheet, setSheet] = useState<Sheet>();
  const open = isOpenStage(event.stage);
  const available = data && event.functions.some((f) => !data.covered.includes(f.id));
  return (
    <>
      {data === undefined ? (
        <p role="status">Checking Booking…</p>
      ) : !data ? (
        <div className={s.stack}>
          <p role="alert">Couldn’t check Booking.</p>
          <Button tone="secondary" disabled={disabled} onClick={() => onChanged(false)}>
            Refresh event
          </Button>
        </div>
      ) : (
        <section className={s.stack} aria-label="Bookings">
          {!!data.links.length && (
            <>
              <div className={s.heading}>
                <h3>
                  Bookings · {data.covered.length} of {event.functions.length} functions covered
                </h3>
                <TextAction disabled={disabled} onClick={() => onChanged(false)}>
                  Refresh
                </TextAction>
              </div>
              {data.links.map((link) => (
                <article className={s.card} key={link.id}>
                  <h3>
                    Booking #{link.id} ·{" "}
                    {event.functions
                      .filter((f) => link.functions.includes(f.id))
                      .map((f) => f.name)
                      .join(", ")}
                  </h3>
                  {link.booking ? <Details booking={link.booking} /> : <strong>Booking unavailable</strong>}
                  {!link.covered.length && (
                    <p className={s.review}>
                      {link.retired ? "Previous link" : "Needs review"} · Verified as{" "}
                      {bookingStatus(link.verified)}
                    </p>
                  )}
                </article>
              ))}
            </>
          )}
          {available && (open || event.stage === "converted") && (
            <>
              {event.stage === "converted" && <p>Review the uncovered functions and plan a new follow-up.</p>}
              <Button
                tone="secondary"
                disabled={disabled}
                onClick={() => setSheet({ event, covered: data.covered, mode: open ? "link" : "reopen" })}
              >
                {open ? "Link existing booking" : "Reopen event"}
              </Button>
            </>
          )}
        </section>
      )}
      {sheet && (
        <BookingSheet
          {...sheet}
          session={session}
          stale={event.revision !== sheet.event.revision}
          close={(saved) => {
            setSheet(undefined);
            if (saved !== undefined) onChanged(saved);
          }}
        />
      )}
    </>
  );
}

type Write = Extract<BookingCommand, { action: "link" | "reopen" }>;
function BookingSheet({
  event,
  covered,
  mode,
  session,
  stale,
  close,
}: Sheet & { session: Session; stale: boolean; close: (saved?: boolean) => void }) {
  const open = mode === "link";
  const rows = handoffFunctions(event.functions, covered).filter((f) => !f.covered);
  const [selected, setSelected] = useState(rows.length === 1 ? [rows[0].id] : []);
  const [number, setNumber] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [problem, setProblem] = useState<BookingProblem>();
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState<Write>();
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const form = useRef<HTMLFormElement>(null);
  const load = useCallback(
    () => (open ? Promise.resolve({ team: [] }) : listActiveStaff(session.client).then((team) => ({ team }))),
    [session.client, open],
  );
  const { result, reload } = useRead(load);
  const team = result && "data" in result ? result.data.team : [];
  const [owner, setOwner] = useState(session.staff.id);
  const [draft, setDraft] = useState(() => initialDraft(event, session.staff.id, undefined, new Date()));
  const refresh = stale || problem === "stale" || problem === "duplicate";
  const frozen = pending || !!retry || refresh;
  const error = stale ? "stale" : problem;
  useEffect(() => {
    if (!pending && (preview || error))
      form.current?.querySelector<HTMLElement>("[role=alert], [data-review]")?.focus();
  }, [pending, error, preview]);

  function command(): BookingCommand {
    if (retry) return retry;
    const base = { event_id: event.id, revision: event.revision };
    if (!open)
      return { ...base, action: "reopen", owner, item: reminder(draft), request_id: crypto.randomUUID() };
    const selection = { ...base, booking_id: number.trim(), functions: selected };
    return preview
      ? { ...selection, action: "link", proof: preview.proof, request_id: crypto.randomUUID() }
      : { ...selection, action: "preview" };
  }
  async function submit() {
    if (busy.current || refresh) return;
    const input = command();
    busy.current = true;
    setPending(true);
    setProblem(undefined);
    try {
      const response = await request(session, input);
      if (!mounted.current) return;
      if ("proof" in response) setPreview(response);
      else if ("revision" in response) close(true);
    } catch (cause) {
      if (!mounted.current) return;
      const kind = cause instanceof RequestProblem ? cause.kind : "retry";
      if (kind === "denied") void session.recheck();
      setProblem(kind);
      if (kind === "retry" && (input.action === "link" || input.action === "reopen")) setRetry(input);
      else {
        setRetry(undefined);
        setPreview(undefined);
      }
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  return (
    <BottomSheet
      open
      title={open ? "Link existing booking" : "Reopen event"}
      pending={pending}
      onDismiss={() => {
        if (!busy.current) close(retry ? false : undefined);
      }}
    >
      <form
        className={s.stack}
        data-crm-booking
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error && (
          <p role="alert" tabIndex={-1}>
            {bookingProblems[error]}
          </p>
        )}
        {open ? (
          preview ? (
            <>
              <article className={s.card} tabIndex={-1} data-review>
                <h3>Booking #{preview.booking.id}</h3>
                <Details booking={preview.booking} />
                <p>
                  For{" "}
                  {rows
                    .filter((f) => selected.includes(f.id))
                    .map((f) => f.name)
                    .join(", ")}
                </p>
              </article>
              <FormHint>
                {preview.converts
                  ? "This covers all functions. Confirming will mark the event Converted and close open work."
                  : "Other functions still need a booking. Follow-ups will stay open."}
              </FormHint>
              <TextAction disabled={frozen} onClick={() => setPreview(undefined)}>
                Change selection
              </TextAction>
            </>
          ) : (
            <>
              <TextField
                label="Booking number"
                inputMode="numeric"
                required
                autoComplete="off"
                value={number}
                disabled={frozen}
                onChange={(e) => setNumber(e.target.value)}
              />
              <h3>Which functions does it cover?</h3>
              {rows.map((row) => (
                <CheckboxTile
                  key={row.id}
                  disabled={frozen}
                  checked={selected.includes(row.id)}
                  label={[
                    row.number + ". " + row.name,
                    scheduleLabel(functionDraft(row)),
                    ...(row.choices?.venues ?? []),
                  ].join(" · ")}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, row.id] : selected.filter((id) => id !== row.id),
                    )
                  }
                />
              ))}
            </>
          )
        ) : !result ? (
          <p role="status">Loading staff…</p>
        ) : !team.length ? (
          <>
            <p role="alert">Couldn’t load staff.</p>
            <Button onClick={reload}>Retry staff</Button>
          </>
        ) : (
          <ReopenFields
            event={event}
            team={team}
            owner={owner}
            onOwner={setOwner}
            draft={draft}
            onDraft={setDraft}
            disabled={frozen}
          />
        )}
        {refresh ? (
          <Button onClick={() => close(false)}>Refresh event</Button>
        ) : (
          <Button
            type="submit"
            pending={pending}
            disabled={open ? !number.trim() || !selected.length : !team.length}
          >
            {retry
              ? "Retry save"
              : !open
                ? "Reopen with follow-up"
                : preview
                  ? preview.converts
                    ? "Confirm link and convert"
                    : "Confirm link"
                  : "Check booking"}
          </Button>
        )}
      </form>
    </BottomSheet>
  );
}
