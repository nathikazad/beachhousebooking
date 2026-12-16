import React from "react";
import { CHANNELS } from "../../../utils/lib/crm/contracts";
import { channelLabels } from "../../../utils/lib/crm/labels";
import { mobile, type IntakeDraft } from "../../../utils/lib/crm/intake";
import { FormHint, SegmentedControl, TextField } from "../ui";

export function ContactEditor({
  contact,
  phoneRef,
  value,
  onChange,
}: {
  contact: IntakeDraft["contacts"][number];
  phoneRef: React.Ref<HTMLInputElement>;
  value: IntakeDraft;
  onChange: (next: IntakeDraft) => void;
}) {
  function update(field: "full_name" | "phone" | "relationship" | "responsibilities", text: string) {
    onChange({
      ...value,
      contacts: value.contacts.map((person) => (person === contact ? { ...person, [field]: text } : person)),
    });
  }
  return (
    <>
      <FormHint>Enter a name and valid mobile number to continue.</FormHint>
      <TextField
        label="Full name"
        required
        autoComplete="off"
        placeholder="Enter a name"
        value={contact.full_name}
        onChange={(e) => update("full_name", e.target.value)}
      />
      <TextField
        ref={phoneRef}
        type="tel"
        required
        label="Mobile number"
        autoComplete="off"
        placeholder="10 digits or + country code"
        error={
          contact.phone && !mobile(contact.phone)
            ? "Enter an Indian mobile or include the international country code."
            : undefined
        }
        value={contact.phone}
        onChange={(e) => update("phone", e.target.value)}
      />
      <TextField
        label="Relationship to the couple"
        list="relationships"
        placeholder="Choose or enter if known"
        value={contact.relationship}
        onChange={(e) => update("relationship", e.target.value)}
      />
      <datalist id="relationships">
        {["Bride", "Groom", "Parent", "Sibling", "Wedding planner", "Friend"].map((role) => (
          <option key={role}>{role}</option>
        ))}
      </datalist>
      {contact.responsibilities !== undefined && (
        <TextField
          label="Responsibilities"
          value={contact.responsibilities}
          onChange={(e) => update("responsibilities", e.target.value)}
        />
      )}
      {value.form_number !== undefined && (
        <TextField
          label="Form number"
          value={value.form_number}
          onChange={(e) => onChange({ ...value, form_number: e.target.value })}
        />
      )}
      {value.bride_name !== undefined && (
        <TextField
          label="Bride’s name"
          value={value.bride_name}
          onChange={(e) => onChange({ ...value, bride_name: e.target.value })}
        />
      )}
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
