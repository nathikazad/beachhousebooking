import { actionLabels } from "../../../utils/lib/crm/labels";
import type { Replacement } from "../../../utils/lib/crm/contracts";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { india } from "../../../utils/lib/crm/today";

export const actions = (Object.keys(actionLabels) as (keyof typeof actionLabels)[]).map((value) => ({
  value,
  label: actionLabels[value],
}));
export function initialDraft(event: EventRecord, staffId: string, now: Date) {
  const when = india(now).add(1, "day").hour(10).minute(0);
  return {
    recipient_contact_id: event.contacts.find((c) => c.is_primary)?.id ?? "",
    assignee_staff_id: staffId,
    action: "call" as Replacement["action"],
    date: when.format("YYYY-MM-DD"),
    time: when.format("HH:mm"),
    note: "",
  };
}
export type Draft = ReturnType<typeof initialDraft>;

export function reminder(draft: Draft): Replacement {
  const { date, time, ...fields } = draft;
  return { ...fields, due_at: date + "T" + time + "+05:30" };
}
