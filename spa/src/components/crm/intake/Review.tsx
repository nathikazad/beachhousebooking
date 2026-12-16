import React from "react";
import moment from "moment-timezone";
import { mobile, type IntakeDraft } from "../../../utils/lib/crm/intake";
import { pricingAnswers } from "../../../utils/lib/crm/pricing";
import { PricingSummary } from "../pricing/PricingFields";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { ReviewRow, ReviewSection, TextAction } from "../ui";
import { channelLabels, actionLabel, repLabels } from "../../../utils/lib/crm/labels";

export type Section = "contact" | "function" | "budget";
const day = (date: string) => moment.utc(date).format("D MMM YYYY");
const time = (value: string) => moment.utc(value, "HH:mm").format("h:mm a");

type ReviewData = {
  contacts: { key: string; name: string; phone: string; relationship?: string | null; is_primary: boolean }[];
  functions: {
    key: string;
    name: string;
    event_date: string | null;
    start_time: string | null;
    end_time: string | null;
    guest_count: number | null;
    notes: string | null;
  }[];
  channel: string;
  received_on: string;
  referral_source: string | null;
};

function Summary({ value, onEdit }: { value: ReviewData; onEdit?: (section: Section) => void }) {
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
      <ReviewSection
        title={value.functions.length === 1 ? "Function" : "Functions"}
        action={edit("function")}
      >
        {value.functions.map((f) => (
          <React.Fragment key={f.key}>
            <ReviewRow label={f.name} value={f.event_date ? day(f.event_date) : "Date pending"} />
            <ReviewRow
              label="Time (IST)"
              value={
                f.start_time || f.end_time
                  ? [f.start_time && "From " + time(f.start_time), f.end_time && "until " + time(f.end_time)]
                      .filter(Boolean)
                      .join(" ")
                  : "Time pending"
              }
            />
            <ReviewRow label="Guests" value={f.guest_count ?? "Unknown"} />
            {f.notes && <ReviewRow label="Schedule" value={f.notes} />}
          </React.Fragment>
        ))}
      </ReviewSection>
    </>
  );
}

export function EventReview({
  value,
  onEdit,
  budgetAction,
}: {
  value: IntakeDraft;
  budgetAction?: React.Ref<HTMLButtonElement>;
  onEdit?: (section: Section) => void;
}) {
  return (
    <>
      <Summary
        onEdit={onEdit}
        value={{
          ...value,
          channel: channelLabels[value.channel],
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
      <PricingSummary
        value={pricingAnswers(value)}
        action={
          onEdit && (
            <TextAction ref={budgetAction} aria-label="Edit budget" onClick={() => onEdit("budget")}>
              Edit
            </TextAction>
          )
        }
      />
    </>
  );
}

export function SavedEventSummary({ event, pricing }: { event: EventRecord; pricing?: React.ReactNode }) {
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
        value={{
          ...event,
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
      {pricing ?? <PricingSummary value={event} />}
    </>
  );
}
