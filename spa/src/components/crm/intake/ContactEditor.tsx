import React from "react";
import { CHANNELS } from "../../../utils/lib/crm/contracts";
import { channelLabels } from "../../../utils/lib/crm/labels";
import { EventContactsForm } from "../contacts";
import { ContactFields } from "../contacts/controls";
import { type IntakeDraft } from "../../../utils/lib/crm/intake";
import { SegmentedControl, TextField } from "../ui";

export function ContactEditor({
  contact,
  phoneRef,
  editingContacts,
  value,
  onChange,
}: {
  contact?: IntakeDraft["contacts"][number];
  editingContacts: boolean;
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
      {editingContacts ? (
        <PaperDetails value={value} onChange={onChange} />
      ) : (
        <InquiryFields value={value} onChange={onChange} />
      )}
    </>
  );
}

export function InquiryFields({
  value,
  onChange,
  inquiryRef,
}: {
  value: IntakeDraft;
  onChange: (next: IntakeDraft) => void;
  inquiryRef?: React.RefObject<HTMLInputElement>;
}) {
  return (
    <>
      <SegmentedControl
        label="How did they contact us?"
        selectedRef={inquiryRef}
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
      <PaperDetails value={value} onChange={onChange} />
    </>
  );
}

// Keep the optional paper fields available from both review shortcuts.
// Contact corrections do not require a date or channel to be entered first.
function PaperDetails({
  value,
  onChange,
}: {
  value: IntakeDraft;
  onChange: (next: IntakeDraft) => void;
}) {
  return (
    <>
      <TextField
        label="Bride’s name · If different"
        autoComplete="off"
        value={value.bride_name}
        onChange={(e) => onChange({ ...value, bride_name: e.target.value })}
      />
      <TextField
        label="Paper form number · Optional"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={value.form_number}
        onChange={(e) => onChange({ ...value, form_number: e.target.value })}
      />
    </>
  );
}
