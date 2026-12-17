import type { Session } from "../follow-ups/model";
import type { Command, HoldReview, ReviewPeriod, Uncommitted } from "../../../utils/lib/crm/holds";
import {
  bookingProblems,
  type BookingCommand,
  type BookingList,
  type BookingProblem,
  type Preview,
} from "../../../utils/lib/crm/bookingLinks";

type Identity = { client: Session["client"]; staff: Pick<Session["staff"], "auth_user_id"> };
export type Problem = BookingProblem | "unexpected" | "session";

export class RequestProblem extends Error {
  constructor(readonly kind: Problem) {
    super(kind);
  }
}

// getSession cannot be cancelled. Bound the whole operation and check the signal
// after authentication so a late session can never start a timed-out write.
export async function request(
  session: Identity,
  command: BookingCommand | Command,
  signal?: AbortSignal,
  beforeSend?: () => void,
) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 15000);
  signal?.addEventListener("abort", abort);
  let sent = false;
  const cancelled = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(new RequestProblem(sent ? "retry" : "session")));
  });
  async function send() {
    const { data, error } = await session.client.auth.getSession();
    controller.signal.throwIfAborted();
    if (error) throw new RequestProblem("session");
    if (!data.session || data.session.user.id !== session.staff.auth_user_id)
      throw new RequestProblem("denied");
    beforeSend?.();
    controller.signal.throwIfAborted();
    sent = true;
    const res = await fetch("/api/crm/booking-links", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token },
      body: JSON.stringify(command),
      cache: "no-store",
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) throw new RequestProblem("denied");
    if (res.status === 400) throw new RequestProblem("invalid");
    const result = await res.json();
    if (!res.ok) {
      if (result?.kind === "changed_retry") throw new RequestProblem("stale");
      if (result?.kind === "unexpected" || Object.hasOwn(bookingProblems, result?.kind))
        throw new RequestProblem(result.kind);
      throw new RequestProblem("retry");
    }
    if (command.action === "review_hold" || command.action === "review_release") {
      const action = command.action === "review_hold" ? "hold" : "release_hold";
      if (
        result?.action === action &&
        typeof result.proof === "string" &&
        /^[a-f0-9]{64}$/.test(result.proof) &&
        typeof result.customer === "string" &&
        result.customer.trim() &&
        typeof result.converts === "boolean" &&
        typeof result.reopens === "boolean" &&
        Array.isArray(result.periods) &&
        result.periods.every(validPeriod) &&
        (action === "hold"
          ? !result.reopens && result.periods.length === 1 && result.periods[0].functions.length === 1
          : !result.converts) &&
        result.periods.some((p: ReviewPeriod) => p.functions.some((f) => f.id === command.function_id))
      )
        return result as HoldReview;
    } else if (command.action === "removal_result" || command.action === "reconcile") {
      if (result?.committed === false && result.revision === undefined && result.replayed === undefined)
        return result as Uncommitted;
      if (
        Number.isSafeInteger(result?.revision) &&
        result.revision > 1 &&
        (command.action === "removal_result" || result.revision === command.decision.revision + 1) &&
        result.replayed === true &&
        result.committed === undefined
      )
        return result as { revision: number };
    } else if (command.action === "preview") {
      if (
        typeof result?.proof === "string" &&
        result.proof &&
        typeof result.converts === "boolean" &&
        result.booking?.id === command.booking_id &&
        Array.isArray(result.booking.periods)
      )
        return result as Preview;
    } else if (command.action === "list") {
      if (
        typeof result?.review === "string" &&
        result.review &&
        Array.isArray(result.covered) &&
        Array.isArray(result.links)
      )
        return result as BookingList;
    } else if (
      result?.revision === command.revision + 1 &&
      typeof result.replayed === "boolean" &&
      result.committed === undefined
    )
      return result as { revision: number };
    throw new RequestProblem("retry");
  }
  try {
    return await Promise.race([send(), cancelled]);
  } catch (error) {
    if (error instanceof RequestProblem) throw error;
    throw new RequestProblem(sent ? "retry" : "session");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function validPeriod(p: ReviewPeriod) {
  return (
    p &&
    Date.parse(p.start) < Date.parse(p.end) &&
    Array.isArray(p.venues) &&
    p.venues.length &&
    p.venues.every((v) => typeof v === "string" && v.trim()) &&
    Array.isArray(p.functions) &&
    p.functions.length &&
    p.functions.every(
      (f) =>
        typeof f?.id === "string" &&
        f.id &&
        typeof f.name === "string" &&
        f.name.trim() &&
        (f.guests === null || (Number.isInteger(f.guests) && f.guests >= 0)),
    )
  );
}

export async function readLinks(session: Identity, event_id: string, revision: number, signal: AbortSignal) {
  try {
    const result = await request(session, { action: "list", event_id, revision }, signal);
    if ("links" in result) return result;
    throw Error("Incomplete read");
  } catch (error) {
    if (error instanceof RequestProblem && error.kind === "denied")
      throw Object.assign(error, { code: "42501" });
    throw error;
  }
}
