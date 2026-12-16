import { DraftFunctions, FunctionList } from "../functions";
import { ServicesSummary } from "../functions/FunctionChoices";
import { functionDraft } from "../../../utils/lib/crm/functions";
import { RecordSections } from "../events/RecordSections";
import React from "react";
import moment from "moment-timezone";
import { pricingAnswers } from "../../../utils/lib/crm/pricing";
import { mobile, type IntakeDraft } from "../../../utils/lib/crm/intake";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { ReviewRow, ReviewSection, TextAction } from "../ui";
import { contactLabels, channelLabels, actionLabel, repLabels } from "../../../utils/lib/crm/labels";

export type Section = "contact" | "inquiry" | "budget" | "reminders" | "progress";

export function EventReview({
  value,
  team = [],
  onEdit,
  returnAction,
  onFunctionsChange,
  editorHost,
}: {
  value: IntakeDraft;
  team?: { id: string; display_name: string }[];
  returnAction?: (section: Section, button: HTMLButtonElement | null) => void;
  editorHost?: React.RefObject<HTMLDivElement>;
  onFunctionsChange?: (items: IntakeDraft["functions"]) => void;
  onEdit?: (section: Section) => void;
}) {
  const edit = (section: Section, label: string = section) =>
    onEdit && (
      <TextAction
        ref={(button) => returnAction?.(section, button)}
        aria-label={"Edit " + label}
        onClick={() => onEdit(section)}
      >
        Edit
      </TextAction>
    );
  const recipient = contactLabels(value.contacts);
  const rep = repLabels(team);
  return (
    <RecordSections
      actions={{ contact: edit("contact"), inquiry: edit("inquiry"), budget: edit("budget") }}
      nextSteps={
        <>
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
                    {f.due_time ? f.due_time + " IST" : "Time pending"}
                    {f.note && <p>{f.note}</p>}
                  </>
                }
              />
            ))}
          </ReviewSection>
          <ReviewSection title="Progress updates" action={edit("progress", "progress update")}>
            <ReviewRow label="Private note" value={value.progress_note.trim() || "None recorded"} />
          </ReviewSection>
        </>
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
        channel: value.channel ? channelLabels[value.channel] : "Channel required",
        ...pricingAnswers(value),
        contacts: value.contacts.map((c) => ({
          ...c,
          name: c.full_name.trim() || "Name required",
          phone: mobile(c.phone) ?? (c.phone.trim() ? "Invalid mobile number" : "Mobile number required"),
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
