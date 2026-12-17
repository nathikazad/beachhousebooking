import React, { useRef, useState } from "react";
import { eventStaff } from "../intake/Review";
import { recipientLabels } from "./Assignment";
import { isOpenStage } from "../../../utils/lib/crm/contracts";
import { repLabels } from "../../../utils/lib/crm/labels";
import { india } from "../../../utils/lib/crm/today";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { SegmentedControl, SelectField, DateTimeRow, TextAreaField, TextField } from "../ui";
import { actions, type Draft, type Staff } from "./model";
import s from "./work.module.css";

type Props = {
  event: EventRecord;
  team: Staff[];
  staffId: string;
  showCallLink: boolean;
  assigneeLabel?: string;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  disabled: boolean;
};

export function ReopenFields({
  owner,
  onOwner,
  ...props
}: Omit<Props, "showCallLink"> & { owner: string; onOwner: (owner: string) => void }) {
  const label = repLabels(props.team);
  return (
    <>
      <SelectField
        label="Event owner"
        required
        disabled={props.disabled}
        value={owner}
        onChange={(e) => onOwner(e.target.value)}
      >
        {!props.team.some((m) => m.id === owner) && (
          <option value={owner} disabled>
            Choose an owner
          </option>
        )}
        {props.team.map((m) => (
          <option key={m.id} value={m.id}>
            {label(m.id)}
          </option>
        ))}
      </SelectField>
      <FollowUpFields {...props} showCallLink={false} />
    </>
  );
}

export function FollowUpFields({
  event,
  team,
  staffId,
  showCallLink,
  assigneeLabel = "Who will follow up?",
  draft,
  onDraft: setDraft,
  disabled,
}: Props) {
  const dateField = useRef<HTMLInputElement>(null);
  const today = india(new Date());
  const dates = [today.format("YYYY-MM-DD"), today.clone().add(1, "day").format("YYYY-MM-DD")];
  const [pick, setPick] = useState(!!draft.date && !dates.includes(draft.date));
  const contactLabel = recipientLabels(event);
  const repLabel = isOpenStage(event.stage) ? eventStaff(event, team) : repLabels(team);
  const recipient = event.contacts.find((c) => c.id === draft.recipient_contact_id);
  return (
    <fieldset disabled={disabled} className={s.fields}>
      <SelectField
        required
        label="Who should we contact?"
        value={draft.recipient_contact_id}
        onChange={(e) => setDraft({ ...draft, recipient_contact_id: e.target.value })}
      >
        {!recipient && (
          <option disabled value={draft.recipient_contact_id}>
            {draft.recipient_contact_id ? "Contact removed · Choose another" : "Choose a contact"}
          </option>
        )}
        {event.contacts.map((c) => (
          <option key={c.id} value={c.id}>
            {[contactLabel(c.id), c.relationship, c.is_primary ? "Primary" : null]
              .filter(Boolean)
              .join(" · ")}
          </option>
        ))}
      </SelectField>
      {showCallLink && recipient && (
        <a className={s.link} href={"tel:" + recipient.person.phone_e164}>
          Call {recipient.person.full_name} · {recipient.person.phone_e164}
        </a>
      )}
      <SelectField
        required
        label={assigneeLabel}
        value={draft.assignee_staff_id}
        onChange={(e) => setDraft({ ...draft, assignee_staff_id: e.target.value })}
      >
        {!team.some((m) => m.id === draft.assignee_staff_id) && (
          <option disabled value={draft.assignee_staff_id}>
            {draft.assignee_staff_id ? "Unavailable rep · Choose another" : "Choose an assignee"}
          </option>
        )}
        {team.map((member) => (
          <option key={member.id} value={member.id}>
            {repLabel(member.id)}
            {member.id === staffId ? " (you)" : ""}
          </option>
        ))}
      </SelectField>
      <SegmentedControl
        label="What happens next?"
        options={actions}
        value={draft.action}
        onChange={(action) => setDraft({ ...draft, action })}
      />
      <SegmentedControl
        label="When?"
        options={
          [
            { value: "today", label: "Today" },
            { value: "tomorrow", label: "Tomorrow" },
            { value: "pick", label: "Pick date" },
          ] as const
        }
        value={
          !draft.date && !pick
            ? null
            : pick || !dates.includes(draft.date)
              ? "pick"
              : draft.date === dates[0]
                ? "today"
                : "tomorrow"
        }
        onChange={(day) => {
          setPick(day === "pick");
          if (day === "pick") {
            dateField.current?.focus();
            dateField.current?.showPicker?.();
          } else
            setDraft({
              ...draft,
              date: india(new Date())
                .add(day === "today" ? 0 : 1, "day")
                .format("YYYY-MM-DD"),
            });
        }}
      />
      <DateTimeRow>
        <TextField
          required
          ref={dateField}
          type="date"
          label="Reminder date"
          value={draft.date}
          onChange={(e) => {
            setPick(true);
            setDraft({ ...draft, date: e.target.value });
          }}
        />
        <TextField
          required
          type="time"
          label="Time (IST)"
          value={draft.time}
          onChange={(e) => setDraft({ ...draft, time: e.target.value })}
        />
      </DateTimeRow>
      <TextAreaField
        label="Note · Optional"
        rows={2}
        value={draft.note}
        onChange={(e) => setDraft({ ...draft, note: e.target.value })}
      />
    </fieldset>
  );
}
