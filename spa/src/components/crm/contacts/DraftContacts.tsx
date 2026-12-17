import React, { useState } from "react";
import {
  editContacts,
  type ContactDraft,
  validContact,
} from "../../../utils/lib/crm/contactDraft";
import { Button, FormHint, TextAction } from "../ui";
import { ContactEditor } from "./ContactEditor";
import { ContactFields, ContactList } from "./controls";

type Draft = { contacts: ContactDraft[] };
type Props = { value: Draft; onChange: (next: Draft) => void };

export function EventContactsForm({ value, onChange }: Props) {
  const [editing, setEditing] = useState<ContactDraft | "add">();
  const { contacts } = value;
  const first = contacts[0];
  return (
    <>
      {contacts.length === 1 ? (
        <>
          <FormHint>Start with the person we should call first.</FormHint>
          <ContactFields
            value={first}
            onChange={(person) => {
              const next = { ...person };
              if (first.phone !== next.phone || first.full_name !== next.full_name)
                delete next.existing_person_id;
              onChange({ contacts: [next] });
            }}
          />
        </>
      ) : (
        <>
          <FormHint>These contacts are shared across all functions.</FormHint>
          <ContactList
            contacts={contacts}
            action={(person, label) => (
              <TextAction aria-label={"Edit " + label} onClick={() => setEditing(person)}>
                Edit
              </TextAction>
            )}
          />
        </>
      )}
      <Button tone="secondary" disabled={!contacts.every(validContact)} onClick={() => setEditing("add")}>
        + Add contact
      </Button>
      {editing && (
        <ContactEditor
          contacts={contacts}
          initial={editing === "add" ? undefined : editing}
          reminders={[]}
          onBack={() => setEditing(undefined)}
          onSave={(change) => {
            onChange(editContacts(contacts, change));
            setEditing(undefined);
          }}
        />
      )}
    </>
  );
}
