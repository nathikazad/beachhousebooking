import React, { useEffect, useState, useRef } from "react";
import {
  defaultFollowUp,
  indiaDay,
  type IntakeDraft,
  type FollowUpDraft,
} from "../../../utils/lib/crm/intake";
import type { Matches, MatchDecision, MatchedEvent } from "../../../utils/lib/crm/matching";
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
import { actionLabels, repLabels } from "../../../utils/lib/crm/labels";
import s from "./intake.module.css";

export type Staff = CrmRows["crm_staff"];

function useIndiaDay() {
  const [day, setDay] = useState(() => indiaDay(new Date()));
  useEffect(() => {
    const refresh = () => setDay(indiaDay(new Date()));
    const midnight = Date.parse(day + "T00:00:00+05:30") + 86400000;
    const timer = setTimeout(refresh, Math.max(0, midnight - Date.now()));
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [day]);
  return day;
}

export function FollowUpForm({
  updating,
  confirmed,
  value,
  onChange,
  staff,
  team,
}: {
  updating?: MatchedEvent;
  confirmed?: { matches: Matches; decision: MatchDecision };
  value: IntakeDraft;
  onChange: (next: IntakeDraft) => void;
  staff: Staff;
  team: Staff[];
}) {
  function recipient(contact: IntakeDraft["contacts"][number]) {
    const choice = confirmed?.decision.people.find((p) => p.key === contact.key);
    if (choice?.kind === "existing")
      return confirmed?.matches.people.find((p) => p.id === choice.personId)?.name ?? contact.full_name;
    return contact.full_name;
  }
  const primary = updating?.primary ?? recipient(value.contacts.find((c) => c.is_primary)!);
  const today = useIndiaDay();
  const label = repLabels(team);
  const options = (
    <>
      <option value="" disabled>
        Choose an active rep
      </option>
      {team.map((rep) => (
        <option key={rep.id} value={rep.id}>
          {label(rep.id)}
          {rep.id === staff.id ? " (you)" : ""}
        </option>
      ))}
    </>
  );
  const change = (follow_ups: FollowUpDraft[]) => onChange({ ...value, follow_ups });
  return (
    <>
      <PersonRow
        name={primary}
        initials={primary
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((word) => word[0])
          .join("")
          .toUpperCase()}
        detail={value.functions.map((f) => f.name).join(", ")}
      />
      {updating ? (
        <p className={s.notice}>
          Updating {updating.primary}’s event · Owner stays {updating.owner}
        </p>
      ) : (
        <SelectField
          label="Event owner"
          value={team.some((rep) => rep.id === value.owner_staff_id) ? value.owner_staff_id : ""}
          onChange={(e) => onChange({ ...value, owner_staff_id: e.target.value })}
        >
          {options}
        </SelectField>
      )}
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
                {recipient(c)}
                {!updating && c.is_primary ? " · Primary" : ""}
              </option>
            ))}
          </SelectField>
          <Reminder
            today={today}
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
        onClick={() =>
          change([
            ...value.follow_ups,
            defaultFollowUp(new Date(), staff.id, value.contacts.find((c) => c.is_primary)!.key),
          ])
        }
      >
        + Add another follow-up
      </Button>
      <p className={s.notice}>All reminders use India time (IST).</p>
    </>
  );
}

function Reminder({
  today,
  item,
  update,
  options,
  active,
}: {
  today: string;
  active: boolean;
  item: FollowUpDraft;
  update: (patch: Partial<FollowUpDraft>) => void;
  options: React.ReactNode;
}) {
  const date = useRef<HTMLInputElement>(null);
  const tomorrow = indiaDay(new Date(today + "T00:00:00+05:30"), 1);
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
          { value: "today", label: "Today" },
          { value: "tomorrow", label: "Tomorrow" },
          { value: "pick", label: "Pick date" },
        ]}
        value={item.due_date === today ? "today" : item.due_date === tomorrow ? "tomorrow" : "pick"}
        onChange={(value) => {
          if (value !== "pick") return update({ due_date: indiaDay(new Date(), value === "today" ? 0 : 1) });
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
