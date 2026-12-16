import React from "react";
import { CHANNELS } from "../../../utils/lib/crm/contracts";
import { channelLabels } from "../../../utils/lib/crm/labels";
import { EventContactsForm } from "../contacts";
import { ContactFields } from "../contacts/controls";
import { type IntakeDraft } from "../../../utils/lib/crm/intake";
import { SegmentedControl, TextField } from "../ui";

export function ContactEditor({
  contact,
  contactsOnly,
  phoneRef,
  value,
  onChange,
}: {
  contactsOnly?: boolean;
  contact?: IntakeDraft["contacts"][number];
  phoneRef: React.Ref<HTMLInputElement>;
  value: IntakeDraft;
  onChange: (next: IntakeDraft) => void;
}) {
  if (contact)
    return (
      <ContactFields
        value={contact}
        phoneRef={phoneRef}
        onChange={(next) =>
          onChange({ ...value, contacts: value.contacts.map((c) => (c.key === next.key ? next : c)) })
        }
      />
    );
  return (
    <>
      <EventContactsForm value={value} onChange={(patch) => onChange({ ...value, ...patch })} />
      {!contactsOnly && <InquiryFields value={value} onChange={onChange} />}
    </>
  );
}

export function InquiryFields({
  value,
  onChange,
}: {
  value: IntakeDraft;
  onChange: (next: IntakeDraft) => void;
}) {
  return (
    <>
      <TextField
        label="Form number"
        value={value.form_number ?? ""}
        onChange={(e) => onChange({ ...value, form_number: e.target.value })}
      />
      <TextField
        label="Bride’s name"
        value={value.bride_name ?? ""}
        onChange={(e) => onChange({ ...value, bride_name: e.target.value })}
      />
      <SegmentedControl
        label="How did they contact us?"
        value={value.channel}
        options={CHANNELS.map((value) => ({
          value,
          label: channelLabels[value],
        }))}
        onChange={(channel) => onChange({ ...value, channel })}
      />
      <TextField
        label="How did they hear about us?"
        list="referrals"
        placeholder="Choose or enter if known"
        value={value.referral_source}
        onChange={(e) => onChange({ ...value, referral_source: e.target.value })}
      />
      <datalist id="referrals">
        {["Google", "Instagram", "Friend or family", "Wedding planner", "Previous event"].map((name) => (
          <option key={name}>{name}</option>
        ))}
      </datalist>
      <TextField
        required
        type="date"
        max="9999-12-31"
        label="Date received"
        value={value.received_on}
        onChange={(e) => onChange({ ...value, received_on: e.target.value })}
      />
    </>
  );
}
