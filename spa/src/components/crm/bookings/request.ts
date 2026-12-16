import type { Session } from "../follow-ups/model";
import {
  bookingProblems,
  type BookingCommand,
  type BookingList,
  type BookingProblem,
  type Preview,
} from "../../../utils/lib/crm/bookingLinks";

export class RequestProblem extends Error {
  constructor(readonly kind: BookingProblem) {
    super(kind);
  }
}

export async function request(session: Session, command: BookingCommand, signal?: AbortSignal) {
  const { data, error } = await session.client.auth.getSession();
  if (error) throw new RequestProblem("retry");
  if (!data.session || data.session.user.id !== session.staff.auth_user_id)
    throw new RequestProblem("denied");
  const timeout = AbortSignal.timeout(15000);
  const res = await fetch("/api/crm/booking-links", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token },
    body: JSON.stringify(command),
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const result = await res.json();
  if (!res.ok) throw new RequestProblem(Object.hasOwn(bookingProblems, result?.kind) ? result.kind : "retry");
  if (command.action === "preview" && result?.proof && result?.booking?.id === command.booking_id)
    return result as Preview;
  if (command.action === "list" && Array.isArray(result?.covered) && Array.isArray(result?.links))
    return result as BookingList;
  if ((command.action === "link" || command.action === "reopen") && result?.revision === command.revision + 1)
    return result as { revision: number };
  throw new RequestProblem("retry");
}

export async function readLinks(session: Session, event_id: string, revision: number, signal: AbortSignal) {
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
