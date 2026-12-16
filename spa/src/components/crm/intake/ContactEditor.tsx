import React from "react";
import { normalizePhone } from "../../../utils/lib/crm/contracts";
import type { IntakeDraft } from "../../../utils/lib/crm/intake";
import { FormHint, SegmentedControl, TextField } from "../ui";

export const channelLabels = { call: "Call", whatsapp: "WhatsApp", walk_in: "Walk-in", other: "Other" };

export function mobile(value: string) {
  try {
    return normalizePhone(value);
  } catch {
    return null;
  }
}

export function ContactEditor({
  value,
  onChange,
}: {
  value: IntakeDraft;
  onChange: (next: IntakeDraft) => void;
}) {
  const primary = value.contacts.find((person) => person.is_primary)!;
  function update(field: "full_name" | "phone" | "relationship", text: string) {
    onChange({
      ...value,
      contacts: value.contacts.map((person) => (person === primary ? { ...person, [field]: text } : person)),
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
        value={primary.full_name}
        onChange={(e) => update("full_name", e.target.value)}
      />
      <TextField
        type="tel"
        required
        label="Mobile number"
        autoComplete="off"
        placeholder="10 digits or + country code"
        error={
          primary.phone && !mobile(primary.phone)
            ? "Enter an Indian mobile or include the international country code."
            : undefined
        }
        value={primary.phone}
        onChange={(e) => update("phone", e.target.value)}
      />
      <TextField
        label="Relationship to the couple"
        list="relationships"
        placeholder="Choose or enter if known"
        value={primary.relationship}
        onChange={(e) => update("relationship", e.target.value)}
      />
      <datalist id="relationships">
        {["Bride", "Groom", "Parent", "Sibling", "Wedding planner", "Friend"].map((role) => (
          <option key={role}>{role}</option>
        ))}
      </datalist>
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
