import { actionLabel } from "../../../utils/lib/crm/labels";
import React, { ReactNode, useState } from "react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import type { ContactChange, ContactResult } from "../../../utils/lib/crm/contacts";
import type { ContactDraft } from "../../../utils/lib/crm/contactDraft";
import { useCrmSession } from "../session";
import { Button, ReviewRow, ReviewSection, TextAction } from "../ui";
import { ContactList, ContactScreen } from "./controls";
import { ContactEditor } from "./ContactEditor";

type Props = {
  event: EventRecord;
  disabled?: boolean;
  onEdit?: (trigger: HTMLButtonElement) => void;
  onChanged: (saved?: boolean) => void | Promise<void>;
  historyAction?: (contact: EventRecord["contacts"][number]) => ReactNode;
};

const when = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function SavedContacts(props: Props) {
  const session = useCrmSession();
  async function save(change: ContactChange): Promise<ContactResult> {
    const { data } = await session.client.auth.getSession();
    if (!data.session || data.session.user.id !== session.staff.auth_user_id) {
      void session.recheck();
      throw "denied";
    }
    const response = await fetch("/api/crm/contacts", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token },
      body: JSON.stringify(change),
    });
    if (response.status === 401 || response.status === 403) {
      void session.recheck();
      throw "denied";
    }
    if (response.status === 409) throw "stale";
    if (response.status === 400) throw "invalid";
    if (!response.ok) throw Error();
    const result = await response.json();
    if (!Array.isArray(result?.matches) && result?.revision !== change.revision + 1) throw Error();
    return result;
  }
  return <ContactSection key={session.staff.id + props.event.id} {...props} save={save} />;
}

export function ContactSection({
  event,
  onChanged,
  disabled,
  onEdit,
  historyAction,
  save,
}: Props & { save: (change: ContactChange) => Promise<ContactResult> }) {
  const [editing, setEditing] = useState<{ record: EventRecord; person?: ContactDraft | "add" }>();
  const record = editing?.record ?? event;
  const contacts = record.contacts.map(
    (c): ContactDraft => ({
      key: c.id,
      existing_person_id: c.person_id,
      full_name: c.person.full_name,
      phone: c.person.phone_e164,
      relationship: c.relationship ?? "",
      responsibilities: c.responsibilities ?? "",
      is_primary: c.is_primary,
    }),
  );
  const person = editing?.person;
  const reminders =
    person && person !== "add"
      ? record.follow_ups
          .filter((f) => !f.completed_at && f.recipient_contact_id === person.key)
          .map((f, i) => ({
            key: f.id,
            label: `${i + 1}. ${actionLabel(f.action)} · ${when.format(new Date(f.due_at))} IST${f.note ? " · " + f.note : ""}`,
          }))
      : [];
  function reload(saved = false) {
    setEditing(undefined);
    // The record owns the refresh error and retries the read only.
    void Promise.resolve(onChanged(saved)).catch(() => {});
  }
  return (
    <ReviewSection
      title={"Contacts · " + contacts.length}
      action={
        <TextAction
          aria-label="Edit contacts"
          disabled={disabled}
          onClick={(e) => {
            onEdit?.(e.currentTarget);
            setEditing({ record: event });
          }}
        >
          Edit
        </TextAction>
      }
    >
      <ContactList
        contacts={contacts}
        call
        action={historyAction && ((p) => historyAction(record.contacts.find((c) => c.id === p.key)!))}
      />
      {record.bride_name && <ReviewRow label="Bride" value={record.bride_name} />}
      {editing && (
        <ContactScreen title="Event contacts" onBack={() => setEditing(undefined)}>
          <ContactList
            contacts={contacts}
            action={(p) => (
              <TextAction
                aria-label={"Edit " + p.full_name}
                onClick={() => setEditing({ record, person: p })}
              >
                Edit
              </TextAction>
            )}
          />
          <Button tone="secondary" onClick={() => setEditing({ record, person: "add" })}>
            + Add contact
          </Button>
          {person && (
            <ContactEditor
              initial={person === "add" ? undefined : person}
              contacts={contacts}
              reminders={reminders}
              onBack={() => setEditing({ record })}
              onReload={reload}
              onSave={async (edit, choice) => {
                const target = { event_id: record.id, revision: record.revision };
                let command: ContactChange;
                if (edit.kind === "remove") {
                  command = {
                    ...target,
                    operation: "unlink",
                    contact_id: edit.key,
                    moves: reminders.map(({ key }) => ({ work_id: key, recipient_id: edit.recipients[key] })),
                  };
                } else {
                  const { full_name, phone, relationship, responsibilities } = edit.person;
                  const fields = {
                    ...target,
                    full_name,
                    phone,
                    relationship,
                    responsibilities: responsibilities ?? null,
                  };
                  command =
                    person === "add"
                      ? { ...fields, operation: "add", choice }
                      : {
                          ...fields,
                          operation: "edit",
                          contact_id: person.key,
                          make_primary: edit.person.is_primary,
                        };
                }
                const result = await save(command);
                if ("revision" in result) reload(true);
                return result;
              }}
            />
          )}
        </ContactScreen>
      )}
    </ReviewSection>
  );
}
