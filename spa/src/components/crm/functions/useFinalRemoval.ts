import { useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import type { BookingList } from "../../../utils/lib/crm/bookingLinks";
import type { Session } from "../follow-ups/model";
import { request, RequestProblem } from "../bookings/request";
import { ModalVisibility } from "../ui/feedback";

export type RemovalContext = {
  session: Session;
  eventId: string;
  enabled: boolean;
  plan?: BookingList["removal"];
  onChanged: (committed: boolean, revision?: number) => void;
};

type Attempt = { controller: AbortController; timer?: ReturnType<typeof setTimeout>; sent: boolean };
type Step = "waiting" | "saving" | "checking" | "saved" | "cancelled" | "changed" | "unknown" | "absent";
const messages = {
  waiting: "Deletion pending · 5 seconds",
  saving: "Deleting the function and converting the inquiry…",
  checking: "Checking whether the function was deleted…",
  saved: "Function deleted. The inquiry was converted and open work closed.",
  cancelled: "Deletion cancelled. No changes were made.",
  changed: "Booking or the event changed. Review the latest details before deleting.",
  unknown: "Couldn’t verify the deletion. Check the result before trying again.",
  absent: "No deletion was recorded. Check the latest event before trying again.",
};

// Remember a cancellation or an opaque receipt ID for this tab and staff
// member only. Never persist a proof, a replayable command or customer data.
const memory = new Map<string, string>();
function remember(key: string, value?: string) {
  if (value) memory.set(key, value);
  else memory.delete(key);
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    /* Private browsing can disable sessionStorage. */
  }
}
function marker(key: string) {
  try {
    return memory.get(key) ?? sessionStorage.getItem(key);
  } catch {
    return memory.get(key);
  }
}

// Conversion closes follow-ups and visits. Keep Undo entirely before the
// transaction, so it never has to recreate or reopen previously closed work.
export function useFinalRemoval(context: RemovalContext | undefined, revision: number, close: () => void) {
  const visible = useContext(ModalVisibility);
  const key = context
    ? ["crm-removal", context.session.staff.id, context.session.staff.auth_user_id, context.eventId].join(":")
    : "";
  const active = useRef<Attempt>();
  const departing = useRef(false);
  const denied = useRef(false);
  const [step, setStep] = useState<Step>();
  // A committed deletion can make the old revision's Booking list unreadable.
  // Only starting a deletion needs that list. Its receipt belongs to this staff member and event.
  const canRecover = visible && !!key;
  const canStart = canRecover && context?.enabled;
  const proof = canStart && context?.plan?.proof;
  const version = context?.session.listVersion;

  const cancel = useCallback(
    (leaving = false) => {
      const attempt = active.current;
      if (!attempt || attempt.sent) return;
      clearTimeout(attempt.timer);
      active.current = undefined;
      attempt.controller.abort();
      // A navigation can unmount the editor before cancellation is shown.
      // Leave the waiting marker for the next verified view in that case.
      if (!leaving) remember(key);
      setStep("cancelled");
    },
    [key],
  );

  useLayoutEffect(() => {
    if (!key) return;
    function hide() {
      if (document.hidden) leave();
      else returned();
    }
    function leave() {
      cancel(true);
    }
    // The native leave prompt can restore focus to the departing document.
    // Keep its cancellation for the next view, even across a staff recheck.
    function navigate() {
      departing.current = true;
      leave();
    }
    function show() {
      departing.current = false;
      returned();
    }
    function interrupt() {
      cancel();
    }
    function returned() {
      if (!departing.current && !document.hidden && !active.current && marker(key) === "waiting") {
        remember(key);
        setStep("cancelled");
      }
    }
    window.addEventListener("pagehide", navigate);
    window.addEventListener("beforeunload", navigate);
    window.addEventListener("pageshow", show);
    window.addEventListener("blur", leave);
    window.addEventListener("focus", returned);
    window.addEventListener("offline", interrupt);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("pagehide", navigate);
      window.removeEventListener("beforeunload", navigate);
      window.removeEventListener("pageshow", show);
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", returned);
      window.removeEventListener("offline", interrupt);
      document.removeEventListener("visibilitychange", hide);
      clearTimeout(active.current?.timer);
      active.current?.controller.abort();
      active.current = undefined;
    };
  }, [key, cancel]);
  useLayoutEffect(() => {
    cancel(!canRecover);
  }, [proof, revision, version, canStart, canRecover, cancel]);

  function finish(next: Step, savedRevision?: number) {
    active.current = undefined;
    if (next !== "unknown") remember(key);
    setStep(next);
    if (savedRevision) close();
    if (next !== "unknown") context?.onChanged(!!savedRevision, savedRevision);
  }

  async function check(reference: string) {
    if (!context || active.current) return;
    denied.current = false;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = { controller, sent: true };
    setStep("checking");
    try {
      const result = await request(
        context.session,
        { action: "removal_result", event_id: context.eventId, reference_id: reference },
        signal,
      );
      if (signal.aborted) return;
      if ("revision" in result) finish("saved", result.revision);
      else finish("absent");
    } catch (error) {
      if (signal.aborted) return;
      finish("unknown");
      if (error instanceof RequestProblem && error.kind === "denied") {
        // Rechecking staff hides and restores the private view. Wait for an
        // explicit retry so that return cannot start another denied check.
        denied.current = true;
        void context.session.recheck();
      }
    }
  }

  function recover() {
    if (!canRecover || active.current) return;
    const value = marker(key);
    if (value === "waiting") {
      if (departing.current) return;
      remember(key);
      setStep("cancelled");
    } else if (value) void check(value);
  }
  // A parent render can replace the callbacks while a receipt is unresolved.
  // Use the latest ones without retrying until access returns or the rep asks.
  const onReturn = useRef(recover);
  useLayoutEffect(() => {
    onReturn.current = recover;
  });
  useLayoutEffect(() => {
    if (!denied.current) onReturn.current();
  }, [key, canRecover]);

  function start(function_id: string) {
    if (
      !context ||
      !proof ||
      context.plan?.function_id !== function_id ||
      active.current ||
      document.hidden ||
      !navigator.onLine ||
      step === "unknown"
    )
      return;
    const { session, eventId } = context;
    const controller = new AbortController();
    const { signal } = controller;
    const request_id = crypto.randomUUID();
    const attempt: Attempt = { controller, sent: false };
    departing.current = false;
    active.current = attempt;
    const until = Date.now() + 5000;
    remember(key, "waiting");
    setStep("waiting");
    // A suspended timer or a delayed auth lookup must never submit later
    // when the user returns. Recheck again at the actual network boundary.
    function ready() {
      return (
        !signal.aborted &&
        !document.hidden &&
        navigator.onLine &&
        Date.now() >= until &&
        Date.now() < until + 1000
      );
    }
    attempt.timer = setTimeout(async () => {
      if (!ready()) return cancel();
      try {
        const result = await request(
          session,
          { action: "remove_and_convert", event_id: eventId, function_id, revision, proof, request_id },
          signal,
          () => {
            if (!ready()) throw new RequestProblem("session");
            attempt.sent = true;
            remember(key, request_id);
            setStep("saving");
          },
        );
        if (signal.aborted) return;
        if ("revision" in result) return finish("saved", result.revision);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof RequestProblem && error.kind === "denied") void session.recheck();
        if (!attempt.sent) return cancel();
        if (error instanceof RequestProblem && error.kind !== "retry" && error.kind !== "unexpected")
          return finish("changed");
      }
      active.current = undefined;
      onReturn.current();
    }, 5000);
  }

  return {
    start,
    cancel,
    recover,
    step,
    busy: step === "waiting" || step === "saving" || step === "checking",
    message: step && messages[step],
    clear() {
      if (!active.current && step !== "unknown") {
        departing.current = false;
        if (step === "cancelled") remember(key);
        setStep(undefined);
      }
    },
  };
}
