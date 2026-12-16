import React, { ReactNode } from "react";
import moment from "moment-timezone";
import { PersonRow, ReviewRow, ReviewSection } from "../ui";
import s from "./events.module.css";

type ReviewData = {
  contacts: {
    key: string;
    name: string;
    phone: string;
    relationship?: string | null;
    responsibilities?: string | null;
    is_primary: boolean;
  }[];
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
  form_number?: string | null;
  bride_name?: string | null;
  notes?: string | null;
  budget_paise: number | null;
};

export function formatInr(paise: number) {
  const fraction = paise % 100;
  return (
    "₹" +
    Math.floor(paise / 100).toLocaleString("en-IN") +
    (fraction ? "." + String(fraction).padStart(2, "0") : "")
  );
}

const day = (date: string) => moment.utc(date).format("D MMM YYYY");
const time = (value: string) => moment.utc(value, "HH:mm").format("h:mm a");

type Props = {
  value: ReviewData;
  actions?: Partial<Record<"contact" | "function" | "inquiry" | "budget", ReactNode>>;
  contacts?: ReactNode;
  functions?: ReactNode;
  services?: ReactNode;
  pricing?: ReactNode;
  nextSteps?: ReactNode;
};

// The review and saved record use the same expanded sections. Each caller
// supplies actions for the fields it can change and owns the edit session.
export function RecordSections({ value, actions, contacts, functions, services, pricing, nextSteps }: Props) {
  return (
    <>
      {contacts ?? (
        <ReviewSection title={"Contacts · " + value.contacts.length} action={actions?.contact}>
          {value.contacts.map((c) => (
            <PersonRow
              key={c.key}
              name={c.name}
              initials={c.name
                .trim()
                .split(/\s+/)
                .slice(0, 2)
                .map((x) => Array.from(x)[0])
                .join("")
                .toUpperCase()}
              detail={
                <span>
                  {[c.is_primary && "Primary", c.relationship].filter(Boolean).join(" · ")}
                  {(c.is_primary || c.relationship) && " · "}
                  <span>{c.phone}</span>
                </span>
              }
              caption={c.responsibilities}
            />
          ))}
          {value.bride_name && <ReviewRow label="Bride" value={value.bride_name} />}
        </ReviewSection>
      )}
      {functions ?? (
        <ReviewSection
          title={value.functions.length === 1 ? "1 function" : value.functions.length + " functions"}
          action={actions?.function}
        >
          {value.functions.map((f, i) => (
            <div className={s.functionCard} key={f.key}>
              <span className={s.number}>{i + 1}</span>
              <div>
                <dl>
                  <dt>{f.name}</dt>
                  <dd>{f.event_date ? day(f.event_date) : "Date pending"}</dd>
                </dl>
                <ReviewRow
                  label="Time (IST)"
                  value={
                    f.start_time || f.end_time
                      ? [
                          f.start_time && "From " + time(f.start_time),
                          f.end_time && "until " + time(f.end_time),
                        ]
                          .filter(Boolean)
                          .join(" ")
                      : "Time pending"
                  }
                />
                <ReviewRow label="Guests" value={f.guest_count ?? "Unknown"} />
                {f.notes && <ReviewRow label="Schedule" value={f.notes} />}
              </div>
            </div>
          ))}
        </ReviewSection>
      )}
      {services}
      {pricing ?? (
        <ReviewSection title="Budget and quotes" action={actions?.budget}>
          <ReviewRow
            label="Budget"
            value={value.budget_paise === null ? "Budget unknown" : formatInr(value.budget_paise)}
          />
          {value.notes && <ReviewRow label="Notes" value={value.notes} />}
        </ReviewSection>
      )}
      {nextSteps}
      <ReviewSection title="Inquiry details" action={actions?.inquiry}>
        {value.form_number && <ReviewRow label="Form number" value={value.form_number} />}
        <ReviewRow label="Received" value={day(value.received_on)} />
        <ReviewRow label="Channel" value={value.channel} />
        <ReviewRow label="Referral" value={value.referral_source || "Unknown"} />
      </ReviewSection>
    </>
  );
}
