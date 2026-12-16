import React from "react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { contactLabels, repLabels } from "../../../utils/lib/crm/labels";
import { actions, type Draft, type Staff } from "../follow-ups/model";
import { SelectField, TextAreaField, TextField } from "../ui";
import s from "./bookings.module.css";

type Props = {
  event: EventRecord;
  team: Staff[];
  owner: string;
  onOwner: (id: string) => void;
  draft: Draft;
  onDraft: (next: Draft) => void;
  disabled: boolean;
};

export function ReopenFields({ event, team, owner, onOwner, draft, onDraft, disabled }: Props) {
  const rep = repLabels(team);
  const contact = contactLabels(
    event.contacts.map((c) => ({ key: c.id, full_name: c.person.full_name, phone: c.person.phone_e164 })),
  );
  return (
    <fieldset className={s.stack} disabled={disabled}>
      <SelectField required label="Event owner" value={owner} onChange={(e) => onOwner(e.target.value)}>
        {!team.some((m) => m.id === owner) && (
          <option value={owner} disabled>
            Choose an owner
          </option>
        )}
        {team.map((m) => (
          <option value={m.id} key={m.id}>
            {rep(m.id)}
          </option>
        ))}
      </SelectField>
      <h3>New follow-up</h3>
      <SelectField
        required
        label="Contact"
        value={draft.recipient_contact_id}
        onChange={(e) => onDraft({ ...draft, recipient_contact_id: e.target.value })}
      >
        {!event.contacts.some((c) => c.id === draft.recipient_contact_id) && (
          <option value={draft.recipient_contact_id} disabled>
            Choose a contact
          </option>
        )}
        {event.contacts.map((c) => (
          <option value={c.id} key={c.id}>
            {contact(c.id)}
          </option>
        ))}
      </SelectField>
      <SelectField
        required
        label="Assigned to"
        value={draft.assignee_staff_id}
        onChange={(e) => onDraft({ ...draft, assignee_staff_id: e.target.value })}
      >
        {!team.some((m) => m.id === draft.assignee_staff_id) && (
          <option value={draft.assignee_staff_id} disabled>
            Choose an assignee
          </option>
        )}
        {team.map((m) => (
          <option value={m.id} key={m.id}>
            {rep(m.id)}
          </option>
        ))}
      </SelectField>
      <SelectField
        required
        label="Action"
        value={draft.action}
        onChange={(e) => onDraft({ ...draft, action: e.target.value as typeof draft.action })}
      >
        {actions.map((a) => (
          <option value={a.value} key={a.value}>
            {a.label}
          </option>
        ))}
      </SelectField>
      <TextField
        required
        type="date"
        label="Reminder date"
        value={draft.date}
        onChange={(e) => onDraft({ ...draft, date: e.target.value })}
      />
      <TextField
        required
        type="time"
        label="Time (IST)"
        value={draft.time}
        onChange={(e) => onDraft({ ...draft, time: e.target.value })}
      />
      <TextAreaField
        label="Note · Optional"
        rows={2}
        value={draft.note}
        onChange={(e) => onDraft({ ...draft, note: e.target.value })}
      />
    </fieldset>
  );
}
