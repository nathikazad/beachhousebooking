import { orderFunctions } from "../../../utils/lib/crm/functions";
import type { useCrmSession } from "../session";
import { actionLabels } from "../../../utils/lib/crm/labels";
export { actionLabel as actionName } from "../../../utils/lib/crm/labels";
import type { FollowUpChange, OwnerChange, Replacement } from "../../../utils/lib/crm/contracts";
import type { CrmRows } from "../../../utils/lib/crm/database.types";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { india } from "../../../utils/lib/crm/today";

export type Staff = CrmRows["crm_staff"];
export type Session = Pick<ReturnType<typeof useCrmSession>, "client" | "staff" | "recheck" | "listVersion">;
export type Work = CrmRows["crm_follow_ups"];
export const actions = (Object.keys(actionLabels) as (keyof typeof actionLabels)[]).map((value) => ({
  value,
  label: actionLabels[value],
}));
export const context = (functions: Pick<CrmRows["crm_functions"], "name" | "event_date" | "start_time">[]) =>
  orderFunctions(functions)
    .map((f) => f.name + " · " + (f.event_date ? india(f.event_date).format("D MMM YYYY") : "Date pending"))
    .join(" / ");

export function initialDraft(event: EventRecord, staffId: string, work: Work | undefined, now: Date) {
  const when = work ? india(work.due_at) : india(now).add(1, "day").hour(10).minute(0);
  return {
    recipient_contact_id: work?.recipient_contact_id ?? event.contacts.find((c) => c.is_primary)?.id ?? "",
    assignee_staff_id: work?.assignee_staff_id ?? staffId,
    action: actions.find((a) => a.value === work?.action)?.value ?? "call",
    date: when.format("YYYY-MM-DD"),
    time: when.format("HH:mm"),
    note: work?.note ?? "",
  };
}
export type Draft = ReturnType<typeof initialDraft>;

export function reminder(draft: Draft, original?: Work): Replacement {
  const { date, time, ...fields } = draft;
  // Changing only the rep must preserve any sub-minute precision from intake.
  const unchanged = original && india(original.due_at).format("YYYY-MM-DDTHH:mm") === date + "T" + time;
  return { ...fields, due_at: unchanged ? original.due_at : date + "T" + time + "+05:30" };
}

export type Result = "saved" | "invalid" | "stale" | "needs_follow_up" | "denied" | "retry";
export async function save(session: Session, command: FollowUpChange | OwnerChange): Promise<Result> {
  try {
    const { data, error } = await session.client.auth.getSession();
    if (error) return "retry";
    if (!data.session || data.session.user.id !== session.staff.auth_user_id) return "denied";
    const response = await fetch("operation" in command ? "/api/crm/follow-ups" : "/api/crm/owner", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    if (response.ok && Number.isInteger(result.revision)) return "saved";
    switch (result.kind) {
      case "invalid":
      case "denied":
      case "needs_follow_up":
        return result.kind;
      case "changed_retry":
      case "stale":
        return "stale";
      default:
        return "retry";
    }
  } catch {
    return "retry";
  }
}
