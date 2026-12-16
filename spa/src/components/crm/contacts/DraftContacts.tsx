import React, { useState } from "react";
import {
  editContacts,
  type ContactDraft,
  type DraftReminder,
  validContact,
} from "../../../utils/lib/crm/contactDraft";
import { Button, FormHint, TextAction } from "../ui";
import { ContactEditor } from "./ContactEditor";
import { ContactFields, ContactList, ContactScreen } from "./controls";

type Draft<T extends DraftReminder> = { contacts: ContactDraft[]; follow_ups: T[] };
type Props<T extends DraftReminder> = { value: Draft<T>; onChange: (next: Draft<T>) => void };

export function EventContactsForm<T extends DraftReminder>({ value, onChange }: Props<T>) {
  const [editing, setEditing] = useState<ContactDraft | "add">();
  const { contacts, follow_ups } = value;
  const first = contacts[0];
  return (
    <>
      {contacts.length === 1 ? (
        <>
          <FormHint>Enter a name and valid mobile number to continue.</FormHint>
          <ContactFields
            value={first}
            onChange={(person) => {
              const next = { ...person };
              if (first.phone !== next.phone || first.full_name !== next.full_name)
                delete next.existing_person_id;
              onChange({ contacts: [next], follow_ups });
            }}
          />
        </>
      ) : (
        <>
          <FormHint>These contacts are shared across all functions.</FormHint>
          <ContactList
            contacts={contacts}
            action={(person) => (
              <TextAction aria-label={"Edit " + person.full_name} onClick={() => setEditing(person)}>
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
          reminders={follow_ups.flatMap((r, i) =>
            editing !== "add" && r.recipient_key === editing.key
              ? [{ key: r.key, label: "Follow-up " + (i + 1) }]
              : [],
          )}
          onBack={() => setEditing(undefined)}
          onSave={(change) => {
            onChange(editContacts(contacts, follow_ups, change));
            setEditing(undefined);
          }}
        />
      )}
    </>
  );
}

export function RecipientPicker({
  contacts,
  value,
  onBack,
  onDone,
  display,
}: {
  contacts: ContactDraft[];
  value: string;
  onBack: () => void;
  display?: (person: ContactDraft) => ContactDraft;
  onDone: (people: ContactDraft[], key: string) => void;
}) {
  const [people, setPeople] = useState(contacts);
  const [selected, setSelected] = useState(value);
  const [adding, setAdding] = useState(false);
  return (
    <ContactScreen
      title="Who should we contact?"
      onBack={onBack}
      bottom={
        <Button disabled={!people.some((c) => c.key === selected)} onClick={() => onDone(people, selected)}>
          Done
        </Button>
      }
    >
      <FormHint>Choose a person for this follow-up. This won’t change the primary contact.</FormHint>
      <ContactList
        contacts={display ? people.map(display) : people}
        action={(c) => (
          <TextAction
            aria-pressed={selected === c.key}
            aria-label={"Choose " + c.full_name}
            onClick={() => setSelected(c.key)}
          >
            {selected === c.key ? "Selected" : "Choose"}
          </TextAction>
        )}
      />
      <Button tone="secondary" onClick={() => setAdding(true)}>
        + Add contact
      </Button>
      {adding && (
        <ContactEditor
          contacts={people}
          reminders={[]}
          onBack={() => setAdding(false)}
          onSave={(change) => {
            if (change.kind === "save") {
              setPeople(editContacts(people, [], change).contacts);
              setSelected(change.person.key);
              setAdding(false);
            }
          }}
        />
      )}
    </ContactScreen>
  );
}
