import { DraftFunctions, FunctionList } from "../functions";
import { ServicesSummary } from "../functions/FunctionChoices";
import { functionDraft, orderFunctions } from "../../../utils/lib/crm/functions";
import { RecordSections } from "../events/RecordSections";
import React from "react";
import moment from "moment-timezone";
import { pricingAnswers } from "../../../utils/lib/crm/pricing";
import { mobile, type IntakeDraft } from "../../../utils/lib/crm/intake";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { ReviewRow, ReviewSection, TextAction } from "../ui";
import { channelLabels, actionLabel, repLabels } from "../../../utils/lib/crm/labels";

export type Section = "contact" | "budget";
function editActions(onEdit?: (section: Section) => void, budgetAction?: React.Ref<HTMLButtonElement>) {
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
    budget: edit("budget"),
  };
}

export function EventReview({
  value,
  onEdit,
  budgetAction,
  onFunctionsChange,
  editorHost,
}: {
  value: IntakeDraft;
  budgetAction?: React.Ref<HTMLButtonElement>;
  editorHost?: React.RefObject<HTMLDivElement>;
  onFunctionsChange?: (items: IntakeDraft["functions"]) => void;
  onEdit?: (section: Section) => void;
}) {
  return (
    <RecordSections
      actions={editActions(onEdit, budgetAction)}
      services={<ServicesSummary items={orderFunctions(value.functions)} />}
      functions={
        onFunctionsChange ? (
          <DraftFunctions
            editorHost={editorHost}
            origin="review"
            value={value.functions}
            onChange={onFunctionsChange}
          />
        ) : (
          <FunctionList value={value.functions} />
        )
      }
      value={{
        ...value,
        channel: channelLabels[value.channel],
        ...pricingAnswers(value),
        contacts: value.contacts.map((c) => ({
          ...c,
          name: c.full_name,
          phone: mobile(c.phone) ?? c.phone,
        })),
      }}
    />
  );
}

type SavedProps = { event: EventRecord } & Omit<
  React.ComponentProps<typeof RecordSections>,
  "value" | "functions"
> & { functions?: React.ReactNode };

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
  const functions = event.functions.map(functionDraft);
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
      functions={<FunctionList value={functions} />}
      services={<ServicesSummary items={orderFunctions(functions)} />}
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
      }}
    />
  );
}
