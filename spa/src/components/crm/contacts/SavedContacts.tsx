import type { ContactHistory } from "./controls";
import { actionLabel } from "../../../utils/lib/crm/labels";
import React, { ReactNode, useEffect, useState } from "react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { contactResult, type ContactChange, type ContactResult } from "../../../utils/lib/crm/contacts";
import type { ContactDraft } from "../../../utils/lib/crm/contactDraft";
import { useCrmSession } from "../session";
import { Button, ReviewRow, ReviewSection, TextAction } from "../ui";
import { ContactList, ContactScreen } from "./controls";
import { ContactEditor } from "./ContactEditor";

type Props = {
  event: EventRecord;
  disabled?: boolean;
  stale?: boolean;
  onDraftChange?: (active: boolean) => void;
  onEdit?: (trigger: HTMLButtonElement | null) => void;
  onChanged: (saved: boolean) => void;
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
  // Webpack drops the entire demo when the local runner hasn't enabled it.
  // Load synchronously so the contacts don't shift after the user starts reading.
  const [history] = useState(() => {
    if (process.env.CRM_CHAT_DEMO_ENABLED === "1") {
      const demo: typeof import("../whatsapp/History") = require("../whatsapp/History");
      return demo.demoHistory();
    }
  });
  async function save(change: ContactChange): Promise<ContactResult> {
    const { data } = await session.client.auth.getSession();
    if (!data.session || data.session.user.id !== session.staff.auth_user_id) {
      void session.recheck();
      throw "denied";
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch("/api/crm/contacts", {
        method: "POST",
        signal: controller.signal,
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
      return contactResult(await response.json(), change.revision);
    } finally {
      clearTimeout(timer);
    }
  }
  return <ContactSection key={session.staff.id + props.event.id} {...props} history={history} save={save} />;
}

export function ContactSection({
  event,
  onChanged,
  disabled,
  stale,
  onDraftChange,
  onEdit,
  historyAction,
  history,
  save,
}: Props & { history?: ContactHistory; save: (change: ContactChange) => Promise<ContactResult> }) {
  const [editing, setEditing] = useState<{
    record: EventRecord;
    person?: ContactDraft | "add";
    conflict?: boolean;
  }>();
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
  const preview = history?.(record);
  const person = editing?.person;
  useEffect(() => {
    if (!person) return;
    onDraftChange?.(true);
    return () => onDraftChange?.(false);
  }, [person, onDraftChange]);
  const reminders =
    person && person !== "add"
      ? record.follow_ups
          .filter((f) => !f.completed_at && f.recipient_contact_id === person.key)
          .map((f, i) => ({
            key: f.id,
            label: `${i + 1}. ${actionLabel(f.action)} · ${when.format(new Date(f.due_at))} IST${f.note ? " · " + f.note : ""}`,
          }))
      : [];
  function reload(saved: boolean) {
    setEditing(undefined);
    onChanged(saved);
  }
  return (
    <ReviewSection
      title={"Contacts · " + contacts.length}
      action={
        <TextAction
          aria-label="Edit contacts"
          disabled={disabled || stale}
          onClick={(e) => {
            onEdit?.(e.currentTarget);
            setEditing({ record: event });
          }}
        >
          Edit
        </TextAction>
      }
    >
      {preview?.heading}
      <ContactList
        history={preview?.row}
        contacts={contacts}
        call={!stale && !editing?.conflict}
        action={historyAction && ((p) => historyAction(record.contacts.find((c) => c.id === p.key)!))}
      />
      {record.bride_name && <ReviewRow label="Bride" value={record.bride_name} />}
      {editing && (
        <ContactScreen
          title="Event contacts"
          onBack={() => {
            // Back can also leave a conflicted editor without pressing Reload.
            if (editing.conflict) return reload(false);
            setEditing(undefined);
            onEdit?.(null);
          }}
        >
          <ContactList
            contacts={contacts}
            action={(p, label) => (
              <TextAction aria-label={"Edit " + label} onClick={() => setEditing({ ...editing, person: p })}>
                Edit
              </TextAction>
            )}
          />
          <Button tone="secondary" onClick={() => setEditing({ ...editing, person: "add" })}>
            + Add contact
          </Button>
          {person && (
            <ContactEditor
              initial={person === "add" ? undefined : person}
              contacts={contacts}
              reminders={reminders}
              onBack={() => setEditing({ ...editing, person: undefined })}
              onReload={() => reload(false)}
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
                const result = await save(command).catch((error) => {
                  if (error === "stale") setEditing({ ...editing, conflict: true });
                  throw error;
                });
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
