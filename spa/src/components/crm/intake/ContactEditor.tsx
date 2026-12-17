import React from "react";
import { SourceField } from "./SourceField";
import { EventContactsForm } from "../contacts";
import { ContactFields } from "../contacts/controls";
import { type IntakeDraft } from "../../../utils/lib/crm/intake";
import { TextField } from "../ui";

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
        <BrideName value={value} onChange={onChange} />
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
  inquiryRef?: React.RefObject<HTMLButtonElement>;
}) {
  return (
    <>
      <BrideName value={value} onChange={onChange} />
      <SourceField
        value={value}
        triggerRef={inquiryRef}
        onChange={(source) => onChange({ ...value, customSource: false, ...source })}
      />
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

// Both review shortcuts let staff correct the bride’s name.
// Contact corrections do not require a date or inquiry source to be entered first.
function BrideName({ value, onChange }: { value: IntakeDraft; onChange: (next: IntakeDraft) => void }) {
  return (
    <TextField
      label="Bride’s name · If different"
      autoComplete="off"
      value={value.bride_name}
      onChange={(e) => onChange({ ...value, bride_name: e.target.value })}
    />
  );
}
