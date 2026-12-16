import React, { useRef } from "react";
import {
  defaultFollowUp,
  indiaDay,
  type IntakeDraft,
  type FollowUpDraft,
} from "../../../utils/lib/crm/intake";
import type { CrmRows } from "../../../utils/lib/crm/database.types";
import {
  Button,
  PersonRow,
  SegmentedControl,
  SelectField,
  TextAction,
  TextAreaField,
  TextField,
} from "../ui";
import s from "./intake.module.css";

export type Staff = CrmRows["crm_staff"];
export const actionLabels = { call: "Call", send_quote: "Send quote", visit: "Visit", other: "Other" };

export function FollowUpForm({
  value,
  onChange,
  staff,
  team,
}: {
  value: IntakeDraft;
  onChange: (next: IntakeDraft) => void;
  staff: Staff;
  team: Staff[];
}) {
  const primary = value.contacts.find((c) => c.is_primary)!;
  const options = (
    <>
      <option value="" disabled>
        Choose an active rep
      </option>
      {team.map((rep) => (
        <option key={rep.id} value={rep.id}>
          {rep.display_name}
          {rep.id === staff.id ? " (you)" : ""}
        </option>
      ))}
    </>
  );
  const change = (follow_ups: FollowUpDraft[]) => onChange({ ...value, follow_ups });
  return (
    <>
      <PersonRow
        name={primary.full_name}
        initials={primary.full_name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((word) => word[0])
          .join("")
          .toUpperCase()}
        detail={value.functions.map((f) => f.name).join(", ")}
      />
      <SelectField
        label="Event owner"
        value={team.some((rep) => rep.id === value.owner_staff_id) ? value.owner_staff_id : ""}
        onChange={(e) => onChange({ ...value, owner_staff_id: e.target.value })}
      >
        {options}
      </SelectField>
      {value.follow_ups.map((item, index) => (
        <section className={s.group} key={item.key} aria-label={`Follow-up ${index + 1}`}>
          {value.follow_ups.length > 1 && <strong>Follow-up {index + 1}</strong>}
          <SelectField
            label="Who should we contact?"
            value={item.recipient_key}
            onChange={(e) =>
              change(value.follow_ups.map((f) => (f === item ? { ...f, recipient_key: e.target.value } : f)))
            }
          >
            {value.contacts.map((c) => (
              <option key={c.key} value={c.key}>
                {c.full_name}
                {c.is_primary ? " · Primary" : ""}
              </option>
            ))}
          </SelectField>
          <Reminder
            item={item}
            update={(patch) => change(value.follow_ups.map((f) => (f === item ? { ...f, ...patch } : f)))}
            options={options}
            active={team.some((rep) => rep.id === item.assignee_staff_id)}
          />
          {value.follow_ups.length > 1 && (
            <TextAction danger onClick={() => change(value.follow_ups.filter((f) => f !== item))}>
              Remove follow-up {index + 1}
            </TextAction>
          )}
        </section>
      ))}
      <Button
        tone="secondary"
        onClick={() => change([...value.follow_ups, defaultFollowUp(new Date(), staff.id, primary.key)])}
      >
        + Add another follow-up
      </Button>
      <p className={s.notice}>All reminders use India time (IST).</p>
    </>
  );
}

function Reminder({
  item,
  update,
  options,
  active,
}: {
  active: boolean;
  item: FollowUpDraft;
  update: (patch: Partial<FollowUpDraft>) => void;
  options: React.ReactNode;
}) {
  const date = useRef<HTMLInputElement>(null);
  const now = new Date();
  const today = indiaDay(now);
  const tomorrow = indiaDay(now, 1);
  return (
    <>
      <SelectField
        label="Who will follow up?"
        value={active ? item.assignee_staff_id : ""}
        onChange={(e) => update({ assignee_staff_id: e.target.value })}
      >
        {options}
      </SelectField>
      <SegmentedControl
        label="What happens next?"
        value={item.action}
        options={Object.entries(actionLabels).map(([value, label]) => ({
          value: value as FollowUpDraft["action"],
          label,
        }))}
        onChange={(action) => update({ action })}
      />
      <SegmentedControl
        label="When?"
        options={[
          { value: today, label: "Today" },
          { value: tomorrow, label: "Tomorrow" },
          { value: "pick", label: "Pick date" },
        ]}
        value={[today, tomorrow].includes(item.due_date) ? item.due_date : "pick"}
        onChange={(value) => {
          if (value !== "pick") return update({ due_date: value });
          date.current?.focus();
          date.current?.showPicker?.();
        }}
      />
      <div className={s.pair}>
        <TextField
          ref={date}
          required
          type="date"
          max="9999-12-31"
          label="Reminder date"
          value={item.due_date}
          onChange={(e) => update({ due_date: e.target.value })}
        />
        <TextField
          required
          type="time"
          label="Time (IST)"
          value={item.due_time}
          onChange={(e) => update({ due_time: e.target.value })}
        />
      </div>
      <TextAreaField
        label="Note · Optional"
        rows={1}
        value={item.note}
        onChange={(e) => update({ note: e.target.value })}
      />
    </>
  );
}
