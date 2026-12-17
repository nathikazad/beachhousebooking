import { functionSummary } from "../../../utils/lib/crm/functions";
import React, { useEffect, useState, useRef } from "react";
import {
  defaultFollowUp,
  inquiryDetails,
  indiaDay,
  type IntakeDraft,
  type FollowUpDraft,
} from "../../../utils/lib/crm/intake";
import type { Matches, MatchDecision } from "../../../utils/lib/crm/matching";
import type { CrmRows } from "../../../utils/lib/crm/database.types";
import {
  Button,
  PersonRow,
  SegmentedControl,
  SelectField,
  TextAction,
  TextAreaField,
  DateTimeRow,
  TextField,
} from "../ui";
import { actionLabels, contactLabels, repLabels } from "../../../utils/lib/crm/labels";
import {
  EventDetails,
  IncomingFunctions,
  personLabel,
  SavedNames,
  UpdateEffects,
} from "../match/MatchSummary";
import { RecipientPicker } from "../contacts";
import s from "./intake.module.css";

export type Staff = CrmRows["crm_staff"];

// Use the same grace period when Continue becomes Save and when reminders move.
export const REPEAT_TAP_MS = 400;
const REPEAT_TAP_PX = 22; // Half a 44px touch target.

// Scrolling can put a different field or Save under the finger. Capture on
// this screen because its sticky Save button is outside the form.
function useRepeatGuard(layout: React.RefObject<HTMLDivElement>) {
  const accepted = useRef<{ x: number; y: number; time: number }>();
  useEffect(() => {
    const screen = layout.current;
    if (!screen) return;
    function ignoreRepeat(event: MouseEvent | TouchEvent) {
      const last = accepted.current;
      if (!last) return;
      // Keyboard and assistive technology clicks report no click count.
      const point = "changedTouches" in event ? event.changedTouches[0] : event.detail ? event : undefined;
      if (!point) return;
      const elapsed = event.timeStamp - last.time;
      const distance = Math.hypot(point.clientX - last.x, point.clientY - last.y);
      if (elapsed < 0 || (elapsed >= REPEAT_TAP_MS && event.detail < 2) || distance >= REPEAT_TAP_PX) {
        accepted.current = undefined;
        return;
      }
      // Cancel focus on press and activation on click, including native radios.
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
    }
    const options = { capture: true, passive: false };
    const types = ["touchend", "mousedown", "click"] as const;
    for (const type of types) screen.addEventListener(type, ignoreRepeat, options);
    return () => {
      for (const type of types) screen.removeEventListener(type, ignoreRepeat, options);
    };
  }, [layout]);
  return (event: React.MouseEvent) => {
    const { clientX: x, clientY: y, detail, timeStamp: time } = event.nativeEvent;
    // A positionless activation has no area to guard.
    accepted.current = detail && (x || y) ? { x, y, time } : undefined;
  };
}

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
  layout,
  confirmed,
  value,
  onChange,
  staff,
  team,
}: {
  layout: React.RefObject<HTMLDivElement>;
  confirmed?: { matches: Matches; decision: MatchDecision };
  value: IntakeDraft;
  onChange: (next: IntakeDraft) => void;
  staff: Staff;
  team: Staff[];
}) {
  const [picking, setPicking] = useState<string>();
  const focusAfterChange = useRef<string>();
  const guardRepeat = useRepeatGuard(layout);
  const multiple = value.follow_ups.length > 1;

  // A fresh ref callback also runs for survivors after removal. Focus once
  // before scrolling so the screen's focus padding applies to the section.
  function reminderStart(key: string) {
    return (target: HTMLElement | null) => {
      if (!target || focusAfterChange.current !== key) return;
      focusAfterChange.current = undefined;
      target.focus({ preventScroll: true });
      target.closest("section")?.scrollIntoView?.({ block: "start" });
    };
  }

  function matchedName(contact: IntakeDraft["contacts"][number]) {
    const choice = confirmed?.decision.people.find((p) => p.key === contact.key);
    if (confirmed && choice?.kind === "existing") {
      const { people } = confirmed.matches;
      return personLabel(people.find((p) => p.id === choice.personId)!, people);
    }
    return contact.full_name;
  }
  const displayName = contactLabels(value.contacts.map((c) => ({ ...c, full_name: matchedName(c) })));
  // The picker can add a new person before the parent draft is committed.
  const recipient = (c: IntakeDraft["contacts"][number]) => displayName(c.key) ?? matchedName(c);
  const target = confirmed?.decision.event;
  const primaryContact = value.contacts.find((c) => c.is_primary)!;
  const primary = recipient(primaryContact);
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
  function addReminder() {
    const item = defaultFollowUp(new Date(), staff.id, primaryContact.key);
    focusAfterChange.current = item.key;
    change([...value.follow_ups, item]);
  }
  function removeReminder(index: number) {
    const remaining = value.follow_ups.filter((_, i) => i !== index);
    focusAfterChange.current = (remaining[index] ?? remaining[index - 1]).key;
    change(remaining);
  }

  function listAction(run: () => void) {
    return {
      // Focus moves to the reminder. A second press must not move it back.
      onMouseDown(event: React.MouseEvent) {
        if (event.button === 0) event.preventDefault();
      },
      onClick(event: React.MouseEvent) {
        // A slow double-click can outlast the guard.
        if (event.detail > 1) return;
        guardRepeat(event);
        run();
      },
    };
  }

  return (
    <>
      {confirmed && target?.kind === "update" ? (
        <>
          <section className={s.notice} aria-label="Event to update">
            <EventDetails
              event={confirmed.matches.events.find((event) => event.id === target.eventId)!}
              matches={confirmed.matches}
            />
          </section>
          <IncomingFunctions functions={value.functions} />
          <UpdateEffects pricing={value} hasInquiryDetails={!!inquiryDetails(value)} />
        </>
      ) : (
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
            detail={functionSummary(value.functions).names.join(", ")}
          />
          <SelectField
            label="Event owner"
            value={team.some((rep) => rep.id === value.owner_staff_id) ? value.owner_staff_id : ""}
            onChange={(e) => onChange({ ...value, owner_staff_id: e.target.value })}
          >
            {options}
          </SelectField>
        </>
      )}
      {confirmed && <SavedNames matches={confirmed.matches} choices={confirmed.decision.people} />}
      {value.follow_ups.map((item, index) => (
        <section className={s.group} key={item.key} aria-label={`Follow-up ${index + 1}`}>
          {multiple && (
            <h2 tabIndex={-1} ref={reminderStart(item.key)}>
              Follow-up {index + 1}
            </h2>
          )}
          <div className={s.recipient}>
            <span id={"prompt-" + item.key}>Who should we contact?</span>
            <Button
              ref={multiple ? undefined : reminderStart(item.key)}
              tone="secondary"
              aria-labelledby={`prompt-${item.key} recipient-${item.key}`}
              onClick={(event) => {
                // Let the picker restore its opener even when taps don't focus buttons.
                event.currentTarget.focus({ preventScroll: true });
                setPicking(item.key);
              }}
            >
              <span id={"recipient-" + item.key}>
                {recipient(value.contacts.find((c) => c.key === item.recipient_key)!)}
                {target?.kind !== "update" &&
                value.contacts.find((c) => c.key === item.recipient_key)?.is_primary
                  ? " · Primary"
                  : ""}
              </span>
            </Button>
          </div>
          {picking === item.key && (
            <RecipientPicker
              contacts={value.contacts}
              value={item.recipient_key}
              display={(c) => ({
                ...c,
                full_name: matchedName(c),
                is_primary: target?.kind !== "update" && c.is_primary,
              })}
              onBack={() => setPicking(undefined)}
              onDone={(contacts, key) => {
                setPicking(undefined);
                onChange({
                  ...value,
                  contacts,
                  follow_ups: value.follow_ups.map((f) =>
                    f.key === item.key ? { ...f, recipient_key: key } : f,
                  ),
                });
              }}
            />
          )}
          <Reminder
            today={today}
            item={item}
            update={(patch) => change(value.follow_ups.map((f) => (f === item ? { ...f, ...patch } : f)))}
            options={options}
            active={team.some((rep) => rep.id === item.assignee_staff_id)}
          />
          {multiple && (
            <TextAction danger {...listAction(() => removeReminder(index))}>
              Remove follow-up {index + 1}
            </TextAction>
          )}
        </section>
      ))}
      <Button tone="secondary" {...listAction(addReminder)}>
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
      <DateTimeRow>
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
      </DateTimeRow>
      <TextAreaField
        label="Note · Optional"
        rows={1}
        value={item.note}
        onChange={(e) => update({ note: e.target.value })}
      />
    </>
  );
}
