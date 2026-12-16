import { RecordSections } from "../events/RecordSections";
import React from "react";
import moment from "moment-timezone";
import { pricingAnswers } from "../../../utils/lib/crm/pricing";
import { mobile, type IntakeDraft } from "../../../utils/lib/crm/intake";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { ReviewRow, ReviewSection, TextAction } from "../ui";
import { channelLabels, actionLabel, repLabels } from "../../../utils/lib/crm/labels";

export type Section = "contact" | "function" | "budget";
type ReviewProps = {
  value: IntakeDraft;
  onEdit?: (section: Section) => void;
  budgetAction?: React.Ref<HTMLButtonElement>;
};
function editActions({ onEdit, budgetAction }: ReviewProps) {
  const edit = (section: Section, label: string = section) =>
    onEdit && (
      <TextAction
        ref={section === "budget" ? budgetAction : undefined}
        aria-label={"Edit " + label}
        onClick={() => onEdit(section)}
      >
        Edit
      </TextAction>
    );
  return {
    contact: edit("contact"),
    inquiry: edit("contact", "inquiry"),
    function: edit("function"),
    budget: edit("budget"),
  };
}

export function EventReview(props: ReviewProps) {
  const { value } = props;
  return (
    <RecordSections
      actions={editActions(props)}
      value={{
        ...value,
        channel: channelLabels[value.channel],
        ...pricingAnswers(value),
        contacts: value.contacts.map((c) => ({
          ...c,
          name: c.full_name,
          phone: mobile(c.phone) ?? c.phone,
        })),
        functions: value.functions.map((f) => ({
          ...f,
          guest_count: f.guest_count.trim() ? Number(f.guest_count) : null,
        })),
      }}
    />
  );
}

type SavedProps = { event: EventRecord } & Omit<React.ComponentProps<typeof RecordSections>, "value">;

export function eventStaff(event: EventRecord) {
  return repLabels([
    { id: event.owner_staff_id, ...event.owner },
    ...event.follow_ups
      .filter((f) => !f.completed_at)
      .map((f) => ({ id: f.assignee_staff_id, ...f.assignee })),
  ]);
}

export function SavedEventSummary({ event, ...sections }: SavedProps) {
  const outstanding = event.follow_ups.filter((f) => !f.completed_at);
  const label = eventStaff(event);
  return (
    <RecordSections
      nextSteps={
        <ReviewSection title="Next steps">
          {!outstanding.length && <p>No outstanding follow-ups</p>}
          {outstanding.map((f) => {
            const person = event.contacts.find((c) => c.id === f.recipient_contact_id)?.person;
            const action = actionLabel(f.action);
            return (
              <ReviewRow
                key={f.id}
                label={action}
                value={
                  <>
                    {person?.full_name} · {label(f.assignee_staff_id)}
                    <br />
                    {moment.tz(f.due_at, "Asia/Kolkata").format("D MMM YYYY · h:mm a")} IST
                    {f.note && <p>{f.note}</p>}
                  </>
                }
              />
            );
          })}
        </ReviewSection>
      }
      {...sections}
      value={{
        ...event,
        notes: null,
        channel: channelLabels[event.channel as keyof typeof channelLabels] ?? event.channel,
        contacts: event.contacts.map((c) => ({
          ...c,
          key: c.id,
          name: c.person.full_name,
          phone: c.person.phone_e164,
        })),
        functions: event.functions.map((f) => ({ ...f, key: f.id })),
      }}
    />
  );
}
