import { DraftFunctions, FunctionList } from "../functions";
import { ServicesSummary } from "../functions/FunctionChoices";
import { functionDraft } from "../../../utils/lib/crm/functions";
import { RecordSections } from "../events/RecordSections";
import React from "react";
import { pricingAnswers } from "../../../utils/lib/crm/pricing";
import { inquiryDetails, mobile, type IntakeDraft } from "../../../utils/lib/crm/intake";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { TextAction } from "../ui";
import { channelLabels, repLabels } from "../../../utils/lib/crm/labels";

export type Section = "contact" | "inquiry" | "budget";
type Actions = Partial<Record<Section, React.Ref<HTMLButtonElement>>>;
function editActions(onEdit?: (section: Section) => void, actions?: Actions) {
  const edit = (section: Section) =>
    onEdit && (
      <TextAction
        ref={actions?.[section]}
        aria-label={"Edit " + section}
        onClick={() => onEdit(section)}
      >
        Edit
      </TextAction>
    );
  return {
    contact: edit("contact"),
    inquiry: edit("inquiry"),
    budget: edit("budget"),
  };
}

export function EventReview({
  value,
  onEdit,
  actions,
  onFunctionsChange,
  editorHost,
}: {
  value: IntakeDraft;
  actions?: Actions;
  editorHost?: React.RefObject<HTMLDivElement>;
  onFunctionsChange?: (items: IntakeDraft["functions"]) => void;
  onEdit?: (section: Section) => void;
}) {
  const details = inquiryDetails(value);
  return (
    <RecordSections
      actions={editActions(onEdit, actions)}
      services={<ServicesSummary items={value.functions} />}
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
        bride_name: details?.bride_name,
        form_number: details?.form_number,
        channel: value.channel ? channelLabels[value.channel] : "Not provided",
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

export function eventStaff(event: EventRecord, team: { id: string; display_name: string }[] = []) {
  return repLabels([
    { id: event.owner_staff_id, ...event.owner },
    ...event.follow_ups
      .filter((f) => !f.completed_at)
      .map((f) => ({ id: f.assignee_staff_id, ...f.assignee })),
    ...team,
  ]);
}

export function SavedEventSummary({ event, ...sections }: SavedProps) {
  const functions = event.functions.map(functionDraft);
  return (
    <RecordSections
      functions={<FunctionList value={functions} />}
      services={<ServicesSummary items={functions} />}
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
