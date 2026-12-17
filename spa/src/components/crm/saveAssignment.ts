import type { FollowUpChange, OwnerChange } from "../../utils/lib/crm/contracts";
import type { useCrmSession } from "./session";

type Session = Pick<ReturnType<typeof useCrmSession>, "client" | "staff" | "recheck">;
type Result =
  | { revision: number }
  | "invalid"
  | "previous"
  | "stale"
  | "denied"
  | "unverified"
  | "retry";

export function saveOwner(session: Session, command: OwnerChange) {
  return post(session, "/api/crm/owner", command);
}

export function saveFollowUp(session: Session, command: FollowUpChange) {
  return post(session, "/api/crm/follow-ups", command);
}

// The CRM session remounts the private tree if the verified staff member changes.
async function denied(session: Session): Promise<"denied" | "unverified"> {
  return (await session.recheck()) ? "denied" : "unverified";
}

async function post(
  session: Session,
  endpoint: string,
  command: OwnerChange | FollowUpChange,
): Promise<Result> {
  try {
    const { data, error } = await session.client.auth.getSession();
    if (error) return "retry";
    if (!data.session || data.session.user.id !== session.staff.auth_user_id) return denied(session);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (response.ok && Number.isInteger(result.revision)) return { revision: result.revision };
    switch (result.kind) {
      case "denied":
        return denied(session);
      case "invalid":
        return result.kind;
      case "changed_retry":
        return endpoint === "/api/crm/follow-ups" ? "previous" : "stale";
      case "stale":
        return "stale";
      default:
        return "retry";
    }
  } catch {
    return "retry";
  }
}
