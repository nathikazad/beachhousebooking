import React from "react";
import { channelLabels } from "../../../utils/lib/crm/labels";
import { EventContactsForm } from "../contacts";
import { ContactFields } from "../contacts/controls";
import { type IntakeDraft } from "../../../utils/lib/crm/intake";
import { SegmentedControl, TextField } from "../ui";

export function ContactEditor({
  contact,
  phoneRef,
  value,
  onChange,
}: {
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
      <SegmentedControl
        label="How did they contact us?"
        value={value.channel}
        options={Object.entries(channelLabels).map(([value, label]) => ({
          value: value as IntakeDraft["channel"],
          label,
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
