import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  bookingNumber,
  bookingProblems,
  type BookingCommand,
  type BookingList,
  type Link,
  type Preview,
} from "../../../utils/lib/crm/bookingLinks";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { handoffFunctions } from "../../../utils/lib/crm/handoff";
import { initialDraft, reminder, type Session } from "../follow-ups/model";
import { BottomSheet, Button, CheckboxTile, FormHint, TextAction, TextField } from "../ui";
import ui from "../ui/ui.module.css";
import { useRead } from "../useRead";
import { BookingCard, Details, functionLabel, invalidFunctions } from "./BookingCard";
import { ReopenFields } from "../follow-ups/FollowUpFields";
import { request, RequestProblem, type Problem } from "./request";
import s from "./bookings.module.css";

export type Review = { event: EventRecord; data: BookingList } & (
  | { mode: "link" | "reopen" | "convert" }
  | { mode: "release"; link: Link }
);
type Props = {
  review: Review;
  session: Session;
  stale: boolean;
  refresh: () => void;
  latest?: (() => void) | "unavailable";
  close: (saved?: boolean) => void;
};
type Write = Extract<BookingCommand, { request_id: string }>;
const titles = {
  link: "Link existing booking",
  reopen: "Reopen event",
  release: "Release invalid links",
  convert: "Convert event",
};
const conversion = "All functions will be covered. Confirming will convert this event and close open work.";
const numberHint =
  "Enter the digits after /booking/ or paste the page address. No address bar? Open Booking in a browser and tap the hold in Logs. The copy icon gives a client link.";

function referenceError(input: string) {
  if (input.includes("/")) return "Use the full address of a Booking details page on this site.";
  if (/^[1-9]\d*$/.test(input.trim())) return "This Booking number is too large. Check the digits in the address.";
  return "Enter a positive number without spaces or leading zeros.";
}

function message(problem: Problem, mode: Review["mode"]) {
  if (problem === "session") return "Couldn’t check your session. This request wasn’t sent. Try again.";
  if (problem === "unexpected")
    return "Booking rejected this request. Check the details or refresh the event.";
  if (problem === "invalid" && mode === "reopen")
    return "Check the owner, contact, assigned staff and reminder date and time.";
  if (problem === "changed" && mode !== "link") return "Booking changed. Refresh the event and review again.";
  return bookingProblems[problem];
}

export function BookingSheet({ review, session, stale, latest, refresh, close }: Props) {
  const { event, data, mode } = review;
  const rows = handoffFunctions(event.functions, data);
  const available = rows.filter((row) => row.state === "unlinked");
  const [selected, setSelected] = useState(available.length === 1 ? [available[0].id] : []);
  const guideId = React.useId();
  const [reference, setReference] = useState({ text: "", number: "", error: "" });
  const [preview, setPreview] = useState<Preview>();
  const [problem, setProblem] = useState<Problem>();
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState<Write>();
  const [acknowledged, setAcknowledged] = useState(false);
  const active = useRef<AbortController>();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => () => active.current?.abort(), []);

  const reopen = mode === "reopen";
  const load = useCallback(
    async () => ({ team: reopen ? await listActiveStaff(session.client) : [] }),
    [session.client, reopen],
  );
  const { result, reload } = useRead(load);
  const team = result && "data" in result ? result.data.team : [];
  const [owner, setOwner] = useState(session.staff.id);
  const [initial] = useState(() => initialDraft(event, session.staff.id, undefined, new Date()));
  const [draft, setDraft] = useState(initial);
  const dirty = reopen && (owner !== session.staff.id || JSON.stringify(initial) !== JSON.stringify(draft));
  const checking = mode === "link" && !preview;
  const error = stale ? "stale" : problem;
  const needsRefresh =
    error === "stale" ||
    error === "duplicate" ||
    error === "release_first" ||
    (error === "changed" && mode !== "link");
  const frozen = pending || !!retry || needsRefresh;
  const canAssign =
    team.some((m) => m.id === owner) &&
    team.some((m) => m.id === draft.assignee_staff_id) &&
    event.contacts.some((c) => c.id === draft.recipient_contact_id);
  const ready = checking
    ? !!reference.number && !!selected.length
    : acknowledged && (!reopen || canAssign);

  useEffect(() => {
    if (!pending) form.current?.querySelector<HTMLElement>("[role=alert], [data-review]")?.focus();
  }, [pending, error, preview, review]);
  useEffect(() => {
    if (!dirty && !pending && !retry) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, pending, retry]);

  function dismiss(refreshEvent = false) {
    if (active.current) return;
    const warning = retry ? "The change may already be saved. " : "";
    if (dirty && !window.confirm(warning + "Discard your event owner and follow-up draft?")) return;
    close(refreshEvent || retry || needsRefresh ? false : undefined);
  }

  function editNumber(value: string, inserted?: string | null) {
    if (frozen) return;
    // A keyboard can insert a whole address without firing a paste event.
    const input = inserted && inserted.length > 1 && inserted.includes("/") ? inserted : value;
    const id = bookingNumber(input, window.location.origin);
    const replaceAddress = input.includes("/") && inserted?.length !== 1;
    if (problem !== "unexpected") setProblem(undefined);
    setReference({
      text: replaceAddress ? id ?? "" : value,
      number: id ?? "",
      error: !input || id ? "" : referenceError(input),
    });
  }

  function command(): BookingCommand {
    if (retry) return retry;
    const base = { event_id: event.id, revision: event.revision };
    if (review.mode === "link") {
      const selection = { ...base, booking_id: reference.number, functions: selected };
      return preview
        ? { ...selection, action: "link", proof: preview.proof, request_id: crypto.randomUUID() }
        : { ...selection, action: "preview" };
    }
    const write = { ...base, review: data.review, request_id: crypto.randomUUID() };
    if (review.mode === "release") return { ...write, action: "release", booking_id: review.link.id };
    if (review.mode === "convert") return { ...write, action: "convert" };
    return { ...write, action: "reopen", owner, item: reminder(draft) };
  }

  async function submit() {
    if (active.current || needsRefresh || (!retry && !ready)) return;
    const input = command();
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setProblem(undefined);
    try {
      const response = await request(session, input, controller.signal);
      if (controller.signal.aborted) return;
      if ("booking" in response) setPreview(response);
      else if ("revision" in response) close(true);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const kind = cause instanceof RequestProblem ? cause.kind : "retry";
      if (kind === "denied") void session.recheck();
      if (kind === "invalid" && reopen) reload();
      setProblem(kind);
      if (kind === "retry" && "request_id" in input) setRetry(input);
      else if (!retry || (kind !== "session" && kind !== "denied")) {
        setRetry(undefined);
        setAcknowledged(false);
        setPreview(undefined);
      }
    } finally {
      active.current = undefined;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  // Keep a dirty draft mounted during a refresh. Only a separate review can
  // adopt the replacement proof, and the old acknowledgement never carries over.
  function reviewLatest() {
    if (!dirty) return dismiss(true);
    if (typeof latest !== "function") return refresh();
    setAcknowledged(false);
    setProblem(undefined);
    setRetry(undefined);
    reload();
    latest();
  }

  const confirm = {
    link: preview?.converts ? "Confirm link and convert" : "Confirm link",
    reopen: "Reopen with follow-up",
    convert: "Confirm conversion",
    release: "Confirm release",
  };
  return (
    <BottomSheet open title={titles[mode]} pending={pending} onDismiss={() => dismiss()}>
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
            {message(error, mode)}
          </p>
        )}
        {mode === "link" &&
          (preview ? (
            <>
              <article className={s.card} tabIndex={-1} data-review>
                <h3>Booking #{preview.booking.id}</h3>
                <Details booking={preview.booking} />
                {available
                  .filter((row) => selected.includes(row.id))
                  .map((row) => (
                    <p key={row.id}>{functionLabel(row)}</p>
                  ))}
              </article>
              <FormHint>
                {preview.converts
                  ? conversion
                  : "Some functions still need a verified link. Follow-ups will stay open."}
              </FormHint>
              <TextAction
                disabled={frozen}
                onClick={() => {
                  setAcknowledged(false);
                  setPreview(undefined);
                }}
              >
                Change selection
              </TextAction>
            </>
          ) : (
            <>
              <div>
                <div aria-live="polite">
                  <TextField
                    label="Booking number"
                    aria-describedby={guideId}
                    error={reference.error}
                    inputMode="numeric"
                    required
                    autoComplete="off"
                    value={reference.text}
                    disabled={frozen}
                    onChange={(e) => editNumber(e.target.value, (e.nativeEvent as InputEvent).data)}
                    onBlur={(e) => {
                      if (e.target.value.includes("/")) editNumber(e.target.value);
                    }}
                    onPaste={(e) => {
                      e.preventDefault();
                      const text = e.clipboardData.getData("text/plain");
                      if (text) editNumber(text);
                    }}
                  />
                </div>
                <p className={ui.hint} id={guideId}>{numberHint}</p>
              </div>
              <h3>Which functions does it cover?</h3>
              {available.map((row) => (
                <CheckboxTile
                  key={row.id}
                  disabled={frozen}
                  checked={selected.includes(row.id)}
                  label={functionLabel(row)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, row.id] : selected.filter((id) => id !== row.id),
                    )
                  }
                />
              ))}
            </>
          ))}
        {review.mode === "release" && (
          <>
            <BookingCard link={review.link} rows={rows} />
            <FormHint>
              Release only the CRM links marked “Needs review” so you can edit those dates.
              {review.link.covered.length
                ? " Covered functions stay linked."
                : " You can then link this number again."}{" "}
              This won’t change or cancel the reservation in Booking.
            </FormHint>
          </>
        )}
        {mode === "convert" && (
          <>
            {data.links
              .filter((link) => link.covered.length)
              .map((link) => (
                <BookingCard key={link.id} link={link} rows={rows} />
              ))}
            <FormHint>{conversion}</FormHint>
          </>
        )}
        {reopen && (
          <>
            <h3 data-review tabIndex={-1}>
              Review affected functions
            </h3>
            {data.links
              .filter((link) => invalidFunctions(link).length)
              .map((link) => (
                <BookingCard key={link.id} link={link} rows={rows} />
              ))}
            {available.map((row) => (
              <p key={row.id}>Uncovered · {functionLabel(row)}</p>
            ))}
            <FormHint>
              Reopening releases only the CRM links marked “Needs review” and creates a follow-up.
              Covered functions stay linked. Reservations in Booking won’t change.
            </FormHint>
            {!!team.length && !canAssign && (
              <p role="alert">An owner, contact or assignee is unavailable. Choose a replacement.</p>
            )}
            {!result ? (
              <p role="status">Loading staff…</p>
            ) : !team.length ? (
              <>
                <p role="alert">Couldn’t load staff.</p>
                <Button onClick={reload}>Retry staff</Button>
              </>
            ) : (
              <ReopenFields
                staffId={session.staff.id}
                assigneeLabel="Assigned to"
                event={event}
                team={team}
                owner={owner}
                onOwner={(value) => {
                  setAcknowledged(false);
                  setOwner(value);
                }}
                draft={draft}
                onDraft={(value) => {
                  setAcknowledged(false);
                  setDraft(value);
                }}
                disabled={frozen}
              />
            )}
          </>
        )}
        {needsRefresh ? (
          dirty && latest === "unavailable" ? (
            <div role="status">
              <p>This event can no longer be reopened. Copy any notes you need before closing.</p>
              {draft.note && <p>{draft.note}</p>}
            </div>
          ) : (
            <Button disabled={pending} onClick={reviewLatest}>
              {dirty && latest ? "Review updated event" : "Refresh event"}
            </Button>
          )
        ) : (
          <>
            {!checking && !retry && (!reopen || !!team.length) && (
              <CheckboxTile
                label="I’ve reviewed the functions and these changes"
                checked={acknowledged}
                disabled={pending}
                onChange={(e) => setAcknowledged(e.target.checked)}
              />
            )}
            <Button type="submit" pending={pending} disabled={!retry && !ready}>
              {retry ? "Retry save" : checking ? "Check booking" : confirm[mode]}
            </Button>
            {(retry || error === "unexpected") && (
              <Button tone="secondary" disabled={pending} onClick={() => dismiss(true)}>
                Close and refresh event
              </Button>
            )}
          </>
        )}
      </form>
    </BottomSheet>
  );
}
