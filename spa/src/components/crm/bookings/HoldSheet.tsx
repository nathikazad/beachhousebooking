import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bookingProblems, bookingStatus, type BookingList } from "../../../utils/lib/crm/bookingLinks";
import type { HoldReview, ReservationCommand } from "../../../utils/lib/crm/holds";
import { listActiveStaff, type EventRecord } from "../../../utils/lib/crm/reads";
import { ReopenFields } from "../reopen/ReopenFields";
import { initialDraft, reminder } from "../reopen/model";
import type { Session } from "../follow-ups/model";
import { BottomSheet, Button, FormHint } from "../ui";
import { useRead } from "../useRead";
import { answersFor, MissingFields, ReviewedSlots, type Answers } from "./HoldFields";
import { request, type Problem } from "./request";
import { problemKind, useReservationSave } from "./useReservationSave";
import s from "./bookings.module.css";
import { LoadingLine } from "../ui/LoadingLine";

export type Selection = { event: EventRecord; data: BookingList } & (
  | { mode: "hold" | "release_hold"; functionId: string }
  | { mode: "reopen" }
);

export type SheetResult = { revision: number } | "refresh" | "conflict";

type Props = {
  selection: Selection;
  session: Session;
  stale: boolean;
  checking?: boolean;
  unavailable?: boolean;
  close: (result?: SheetResult) => void;
  refresh: () => void;
  latest?: () => void;
};
const title = { hold: "Hold this date?", release_hold: "Release this hold?", reopen: "Reopen event" };
const confirm = { hold: "Confirm hold", release_hold: "Release hold", reopen: "Reopen with follow-up" };
const retry = { hold: "Retry hold", release_hold: "Retry release", reopen: "Retry reopening" };
const withdrawn = {
  hold: "This event changed. You can no longer hold this date here. Check availability on the event.",
  release_hold:
    "This event changed. You can no longer release this hold here. Check the reservation on the event.",
  reopen: "This event changed. You can no longer reopen it from this review.",
};

type Check = Extract<ReservationCommand, { action: "review_hold" | "review_release" }>;
function useReview(session: Session, input: Check | undefined, attempt: number) {
  const {
    client,
    staff: { auth_user_id },
    recheck,
  } = session;
  const [state, setState] = useState<{
    input: Check;
    attempt: number;
    value?: HoldReview;
    error?: Problem;
  }>();
  // A staff check can detach and restore the private tree, rebuilding the
  // same review. Repeated denials must wait for an explicit Check again.
  const [denied, setDenied] = useState<number>();
  useEffect(() => {
    if (!input || denied === attempt) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(
      async () => {
        try {
          const result = await request({ client, staff: { auth_user_id } }, input, signal);
          if (signal.aborted) return;
          if ("periods" in result) setState({ input, attempt, value: result });
          else setState({ input, attempt, error: "uncertain" });
        } catch (error) {
          if (signal.aborted) return;
          const kind = problemKind(error);
          if (kind === "denied") {
            setDenied(attempt);
            void recheck();
          }
          setState({ input, attempt, error: kind });
        }
      },
      input.action === "review_hold" && Object.keys(input.fill).length ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [input, client, auth_user_id, recheck, denied, attempt]);
  if (input && denied === attempt) return { input, attempt, error: "denied" as const };
  return state?.input === input && state?.attempt === attempt ? state : undefined;
}

function message(error: Problem) {
  if (error === "session") return "Couldn’t check your session. The change was not sent.";
  if (error === "unexpected" || error === "retry")
    return "Couldn’t check Booking. Check your connection and try again.";
  if (error === "invalid") return "Check the details, including any new owner or reminder.";
  return bookingProblems[error];
}

export function CoverageChanges({ data }: { data: BookingList }) {
  return (
    <>
      {data.links.map((link) => {
        const affected = link.current.filter((id) => !link.covered.includes(id));
        if (!affected.length) return null;
        return (
          <div className={s.card} key={link.id}>
            <h3>
              Booking #{link.id} · {link.booking ? bookingStatus(link.booking.status) : "Unavailable"}
            </h3>
            <p>Check coverage for {affected.map((id) => link.names[id]).join(", ")}.</p>
          </div>
        );
      })}
    </>
  );
}

export function HoldSheet({
  selection,
  session,
  stale,
  checking,
  unavailable,
  close,
  refresh,
  latest,
}: Props) {
  const { event, mode, data } = selection;
  const item =
    selection.mode !== "reopen" ? event.functions.find((f) => f.id === selection.functionId) : undefined;
  const [answers, setAnswers] = useState<Answers>({});
  const missing =
    mode === "hold" &&
    item &&
    (!item.choices?.venues.length ||
      !item.event_date ||
      !item.start_time ||
      !item.end_time ||
      item.guest_count === null);
  const reopen = mode === "reopen" || (mode === "release_hold" && event.stage === "converted");
  const [owner, setOwner] = useState(event.owner_staff_id);
  const [initial] = useState(() => initialDraft(event, session.staff.id, new Date()));
  const [draft, setDraft] = useState(initial);
  const dirty =
    (missing && Object.keys(answers).length > 0) ||
    (reopen && (owner !== event.owner_staff_id || JSON.stringify(initial) !== JSON.stringify(draft)));
  const [version, setVersion] = useState(0);
  const load = useCallback(
    async () => ({ team: reopen ? await listActiveStaff(session.client) : [] }),
    [session.client, reopen],
  );
  const { result, reload } = useRead(load);
  const team = result && "data" in result ? result.data.team : [];
  const canAssign =
    !!draft.date &&
    !!draft.time &&
    team.some((m) => m.id === owner) &&
    team.some((m) => m.id === draft.assignee_staff_id) &&
    event.contacts.some((c) => c.id === draft.recipient_contact_id);
  const input = useMemo<Check | undefined>(() => {
    if (checking || stale || !item) return;
    const target = { event_id: event.id, revision: event.revision, function_id: item.id };
    if (mode === "release_hold") return { ...target, action: "review_release" };
    const fill = answersFor(item, answers);
    if (fill) return { ...target, action: "review_hold", fill };
  }, [event, item, mode, checking, stale, answers]);
  const review = useReview(session, input, version);
  const { submit, recovery, busy, problem, clear } = useReservationSave(session, (revision) =>
    close({ revision }),
  );
  const retryChanged =
    recovery?.step === "retry" &&
    "proof" in recovery.decision &&
    review?.value &&
    recovery.decision.proof !== review.value.proof;
  const error = problem ?? review?.error ?? (retryChanged ? "changed" : undefined);
  const needsCheck = error === "uncertain" || error === "denied" || error === "session";
  const needsRefresh =
    stale || error === "stale" || error === "changed" || error === "scope" || error === "conflict";
  const frozen = !!busy || !!recovery || needsRefresh || needsCheck;
  const reviewed = mode === "reopen" || (review?.value?.action === mode && review.value.reopens === reopen);
  const current = !checking && !needsRefresh && !needsCheck;
  const ready = !checking && !frozen && (!reopen || canAssign) && reviewed;
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!busy && (error || recovery)) alert.current?.focus();
  }, [busy, error, recovery]);
  useEffect(() => {
    if (!busy && error === "conflict" && !dirty) close("conflict");
  }, [busy, error, dirty, close]);
  useEffect(() => {
    if (!dirty && !busy && !recovery) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy, recovery]);

  function dismiss(reload = false) {
    if (busy) return;
    const warning = recovery?.step === "check" ? "The change may already be saved. " : "";
    if (dirty && !window.confirm(warning + "Discard your unsaved changes?")) return;
    // A failed check invalidates the card even if the rep started another
    // review and dismissed it before it finished. Keep a parent read in flight.
    const unverified = mode !== "reopen" && !checking && (error || !reviewed);
    close(reload || recovery || needsRefresh || unverified ? "refresh" : undefined);
  }

  function commit() {
    if (!ready) return;
    const base = { event_id: event.id, revision: event.revision, request_id: crypto.randomUUID() };
    const work = { owner, item: reminder(draft) };
    if (mode === "reopen") return void submit({ ...base, action: "reopen", review: data.review, ...work });
    if (!input || !review?.value) return;
    const consent = { ...base, proof: review.value.proof, function_id: input.function_id };
    if (input.action === "review_hold") void submit({ ...consent, action: "hold", fill: input.fill });
    else void submit({ ...consent, action: "release_hold", ...(reopen && { reopen: work }) });
  }

  function reviewAgain() {
    clear();
    reload();
    if (needsRefresh) {
      if (latest) latest();
      else if (dirty) refresh();
      else dismiss(true);
    } else setVersion((n) => n + 1);
  }

  return (
    <BottomSheet open pending={!!busy} title={title[mode]} onDismiss={() => dismiss()}>
      <div data-crm-booking className={s.stack}>
        {missing && (
          <MissingFields
            item={item}
            answers={answers}
            disabled={!!busy || !!recovery || stale}
            onChange={(value) => {
              clear();
              setAnswers(value);
            }}
          />
        )}
        {mode === "reopen" && (
          <>
            <CoverageChanges data={data} />
            <p>
              Reopen to follow up on uncovered functions. Other verified bookings stay linked. This won’t free
              any dates in Booking.
            </p>
          </>
        )}
        {input && !review && <p role="status">Checking Booking…</p>}
        {review?.value && current && <ReviewedSlots review={review.value} />}
        {reopen && (
          <>
            {mode === "release_hold" && (
              <p>Releasing will reopen this event. Choose its owner and next follow-up.</p>
            )}
            {result && "failed" in result ? (
              <Button tone="secondary" onClick={reload}>
                Retry staff list
              </Button>
            ) : !result ? (
              <LoadingLine />
            ) : (
              <ReopenFields
                event={event}
                team={team}
                staffId={session.staff.id}
                draft={draft}
                onDraft={(value) => {
                  clear();
                  setDraft(value);
                }}
                owner={owner}
                onOwner={(value) => {
                  clear();
                  setOwner(value);
                }}
                disabled={frozen}
              />
            )}
          </>
        )}
        {busy === "checking" ? (
          <p role="status">Checking whether Booking saved the change…</p>
        ) : recovery && (recovery.step === "check" || (current && reviewed)) ? (
          <>
            <p role="alert" ref={alert} tabIndex={-1}>
              {recovery.step === "check"
                ? "We couldn’t verify the result. Check before trying again."
                : "Booking checked the original request. No change was saved."}
            </p>
            <Button
              pending={!!busy}
              onClick={() => void submit(recovery.decision, recovery.step === "check")}
              tone={recovery.step === "retry" && mode === "release_hold" ? "danger" : "primary"}
            >
              {recovery.step === "check" ? "Check result" : retry[mode]}
            </Button>
          </>
        ) : checking ? (
          <p role="status">Checking Booking…</p>
        ) : unavailable ? (
          <>
            <p role="alert" ref={alert} tabIndex={-1}>
              {withdrawn[mode]}
            </p>
            <Button tone="secondary" disabled={!!busy} onClick={() => dismiss()}>
              Back to event
            </Button>
          </>
        ) : needsRefresh || needsCheck || review?.error ? (
          <>
            <p role="alert" ref={alert} tabIndex={-1}>
              {stale ? bookingProblems.stale : message(error!)}
            </p>
            <Button tone="secondary" disabled={!!busy} onClick={reviewAgain}>
              {latest ? "Review latest" : needsRefresh ? "Refresh event" : "Check again"}
            </Button>
          </>
        ) : (
          <>
            {problem && (
              <p role="alert" ref={alert} tabIndex={-1}>
                {message(problem)}
              </p>
            )}
            {mode === "hold" && !review?.value && !input && (
              <FormHint>Complete the missing details to check Booking.</FormHint>
            )}
            <Button
              pending={!!busy}
              disabled={!ready}
              tone={mode === "release_hold" ? "danger" : "primary"}
              onClick={commit}
            >
              {confirm[mode]}
            </Button>
          </>
        )}
        {mode === "release_hold" && current && recovery?.step !== "check" && (
          <Button tone="secondary" disabled={!!busy} onClick={() => dismiss()}>
            Keep hold
          </Button>
        )}
      </div>
    </BottomSheet>
  );
}
