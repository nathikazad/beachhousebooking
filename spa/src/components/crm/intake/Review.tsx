import { DraftFunctions, FunctionList } from "../functions";
import { ServicesSummary } from "../functions/FunctionChoices";
import { functionDraft } from "../../../utils/lib/crm/functions";
import { PricingSummary } from "../pricing/PricingFields";
import { RecordSections } from "../events/RecordSections";
import React from "react";
import moment from "moment-timezone";
import { pricingAnswers } from "../../../utils/lib/crm/pricing";
import { inquiryDetails, mobile, type IntakeDraft } from "../../../utils/lib/crm/intake";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { ReviewRow, ReviewSection, TextAction } from "../ui";
import { contactLabels, actionLabel, repLabels } from "../../../utils/lib/crm/labels";

export type Section = "contact" | "inquiry" | "budget" | "reminders" | "progress";

export function EventReview({
  value,
  team = [],
  onEdit,
  actions,
  progress,
  onFunctionsChange,
  editorHost,
}: {
  value: IntakeDraft;
  team?: { id: string; display_name: string }[];
  progress?: React.ReactNode;
  actions?: Partial<Record<Section, React.Ref<HTMLButtonElement>>>;
  editorHost?: React.RefObject<HTMLDivElement>;
  onFunctionsChange?: (items: IntakeDraft["functions"]) => void;
  onEdit?: (target: Section | "quote") => void;
}) {
  const edit = (section: Section, label: string = section) =>
    onEdit && (
      <TextAction
        ref={actions?.[section]}
        aria-label={"Edit " + label}
        onClick={() => onEdit(section)}
      >
        Edit
      </TextAction>
    );
  const details = inquiryDetails(value);
  const recipient = contactLabels(value.contacts);
  const rep = repLabels(team);
  const pricing = pricingAnswers(value);
  const sections = (
    <RecordSections
      actions={{ contact: edit("contact"), inquiry: edit("inquiry") }}
      pricing={
        <PricingSummary
          value={pricing}
          action={edit("budget")}
          onEditQuote={onEdit && (() => onEdit("quote"))}
        />
      }
      draftSteps={
        <ReviewSection title="Next steps" action={edit("reminders", "next steps")}>
          {value.follow_ups.map((f) => (
            <ReviewRow
              key={f.key}
              label={actionLabel(f.action)}
              value={
                <>
                  {recipient(f.recipient_key) || "Name required"} · {rep(f.assignee_staff_id)}
                  <br />
                  {f.due_date ? moment.utc(f.due_date).format("D MMM YYYY") : "Date pending"} ·{" "}
                  {f.due_time ? moment.utc(f.due_time, "HH:mm").format("h:mm a") + " IST" : "Time pending"}
                  {f.note && <p>{f.note}</p>}
                </>
              }
            />
          ))}
        </ReviewSection>
      }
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
        ...pricing,
        contacts: value.contacts.map((c) => ({
          ...c,
          name: c.full_name.trim() || "Name required",
          phone: mobile(c.phone) ?? (c.phone.trim() ? "Invalid mobile number" : "Mobile number required"),
        })),
      }}
    />
  );
  return (
    <>
      {sections}
      <ReviewSection title="Progress updates" action={edit("progress", "progress update")}>
        {progress ?? <ReviewRow label="Private note" value={value.progress_note.trim() || "None recorded"} />}
      </ReviewSection>
    </>
  );
}

type SavedProps = { event: EventRecord } & Omit<
  React.ComponentProps<typeof RecordSections>,
  "value" | "functions" | "draftSteps"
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
