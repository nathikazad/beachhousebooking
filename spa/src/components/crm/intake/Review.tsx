import React, { type ReactNode } from "react";
import { DraftFunctions, FunctionList } from "../functions";
import { functionDraft } from "../../../utils/lib/crm/functions";
import moment from "moment-timezone";
import { mobile, budgetPaise, type IntakeDraft } from "../../../utils/lib/crm/intake";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { ReviewRow, ReviewSection, TextAction } from "../ui";
import { channelLabels, actionLabel, repLabels } from "../../../utils/lib/crm/labels";

export type Section = "contact" | "budget";
const day = (date: string) => moment.utc(date).format("D MMM YYYY");

function amount(paise: number | null) {
  if (paise === null) return "Budget unknown";
  const fraction = paise % 100;
  return (
    "₹" +
    Math.floor(paise / 100).toLocaleString("en-IN") +
    (fraction ? "." + String(fraction).padStart(2, "0") : "")
  );
}

type ReviewData = {
  contacts: { key: string; name: string; phone: string; relationship?: string | null; is_primary: boolean }[];
  channel: string;
  received_on: string;
  referral_source: string | null;
  budget_paise: number | null;
};

function Summary({
  value,
  functions,
  onEdit,
}: {
  value: ReviewData;
  functions: ReactNode;
  onEdit?: (section: Section) => void;
}) {
  const edit = (section: Section) =>
    onEdit && (
      <TextAction aria-label={"Edit " + section} onClick={() => onEdit(section)}>
        Edit
      </TextAction>
    );
  return (
    <>
      <ReviewSection title="Contact and inquiry" action={edit("contact")}>
        {value.contacts.map((c) => (
          <React.Fragment key={c.key}>
            <ReviewRow
              label={c.is_primary ? "Primary" : "Contact"}
              value={[c.name, c.relationship].filter(Boolean).join(" · ")}
            />
            <ReviewRow label="Mobile" value={c.phone} />
          </React.Fragment>
        ))}
        <ReviewRow label="Received" value={day(value.received_on) + " · " + value.channel} />
        <ReviewRow label="Referral" value={value.referral_source || "Unknown"} />
      </ReviewSection>
      {functions}
      <ReviewSection title="Budget" action={edit("budget")}>
        <ReviewRow label="Budget" value={amount(value.budget_paise)} />
      </ReviewSection>
    </>
  );
}

export function EventReview({
  value,
  onEdit,
  onFunctionsChange,
  editorHost,
}: {
  value: IntakeDraft;
  editorHost?: React.RefObject<HTMLDivElement>;
  onFunctionsChange?: (items: IntakeDraft["functions"]) => void;
  onEdit?: (section: Section) => void;
}) {
  return (
    <>
      <Summary
        onEdit={onEdit}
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
          budget_paise: budgetPaise(value.budget),
          contacts: value.contacts.map((c) => ({
            ...c,
            name: c.full_name,
            phone: mobile(c.phone) ?? c.phone,
          })),
        }}
      />
      {value.notes && <ReviewRow label="Notes" value={value.notes} />}
    </>
  );
}

export function SavedEventSummary({ event, functions }: { event: EventRecord; functions?: ReactNode }) {
  const outstanding = event.follow_ups.filter((f) => !f.completed_at);
  const label = repLabels([
    { id: event.owner_staff_id, ...event.owner },
    ...outstanding.map((f) => ({ id: f.assignee_staff_id, ...f.assignee })),
  ]);
  return (
    <>
      <ReviewSection title={event.contacts[0].person.full_name}>
        <ReviewRow label="Owner" value={label(event.owner_staff_id)} />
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
      <Summary
        functions={functions ?? <FunctionList value={event.functions.map(functionDraft)} />}
        value={{
          ...event,
          channel: channelLabels[event.channel as keyof typeof channelLabels] ?? event.channel,
          contacts: event.contacts.map((c) => ({
            ...c,
            key: c.id,
            name: c.person.full_name,
            phone: c.person.phone_e164,
          })),
        }}
      />
    </>
  );
}
