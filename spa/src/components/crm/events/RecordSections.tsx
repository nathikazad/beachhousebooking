import React, { ReactNode } from "react";
import moment from "moment-timezone";
import { PersonRow, ReviewRow, ReviewSection } from "../ui";

import { PricingSummary } from "../pricing/PricingFields";
import type { Pricing } from "../../../utils/lib/crm/pricing";

type ReviewData = Pricing & {
  contacts: {
    key: string;
    name: string;
    phone: string;
    relationship?: string | null;
    responsibilities?: string | null;
    is_primary: boolean;
  }[];
  channel: string;
  received_on: string;
  referral_source: string | null;
  form_number?: string | null;
  bride_name?: string | null;
};

const day = (date: string) => moment.utc(date).format("D MMM YYYY");
type Props = {
  value: ReviewData;
  actions?: Partial<Record<"contact" | "inquiry" | "budget", ReactNode>>;
  functions: ReactNode;
  contacts?: ReactNode;
  services?: ReactNode;
  pricing?: ReactNode;
  draftSteps?: ReactNode;
};

// The review and saved record use the same expanded sections. Each caller
// supplies actions for the fields it can change and owns the edit session.
export function RecordSections({ value, actions, contacts, functions, services, pricing, draftSteps }: Props) {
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
      {functions}
      {services}
      {pricing ?? <PricingSummary title="Budget and quotes" value={value} action={actions?.budget} />}
      {draftSteps}
      <ReviewSection title="Inquiry details" action={actions?.inquiry}>
        {value.form_number && <ReviewRow label="Form number" value={value.form_number} />}
        <ReviewRow label="Received" value={value.received_on ? day(value.received_on) : "Date required"} />
        <ReviewRow label="Channel" value={value.channel} />
        <ReviewRow label="Referral" value={value.referral_source || "Unknown"} />
      </ReviewSection>
    </>
  );
}
