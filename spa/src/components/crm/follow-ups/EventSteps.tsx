import React, { useEffect, useRef, useState } from "react";
import { FiPlus } from "react-icons/fi";
import { Toast } from "../ui";
import { type EventRecord } from "../../../utils/lib/crm/reads";
import { isOpenStage } from "../../../utils/lib/crm/contracts";
import { india } from "../../../utils/lib/crm/today";
import type { Session } from "./model";
import type { EditingState } from "./Editor";
import { useReminders } from "./Reminders";
import s from "./reminders.module.css";

export type StepsProps = {
  event: EventRecord;
  disabled?: boolean;
  arrival?: { prompt: boolean };
  onChanged: (saved: boolean) => void;
  onEditingChange?: (state: EditingState) => void;
};
export function EventSteps({
  event,
  session,
  disabled,
  arrival,
  onEditingChange,
  onChanged,
}: StepsProps & { session: Session }) {
  const active = isOpenStage(event.stage);
  const rows = event.follow_ups.filter((w) => !w.completed_at);
  const section = useRef<HTMLElement>(null);
  const automatic = useRef(!!arrival?.prompt);
  const [notice, setNotice] = useState(!!arrival && !arrival.prompt);
  const selection = { eventId: event.id, revision: event.revision };
  const { row, controls, locked, add, fallback, editing } = useReminders(
    session,
    rows,
    (receipt) => onChanged(!!receipt),
    {
      disabled,
      revision: event.revision,
      onEditingChange,
      initial: arrival?.prompt && active ? { ...selection, automatic: true } : undefined,
    },
  );
  useEffect(() => {
    if (!automatic.current) return;
    section.current?.scrollIntoView?.({ block: "end" });
    if (!editing) {
      automatic.current = false;
      if (document.activeElement === document.body) fallback.current?.focus({ preventScroll: true });
    }
  }, [editing, fallback]);
  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => setNotice(false), 4000);
      return () => clearTimeout(timer);
    }
  }, [notice]);
  const today = india(new Date()).startOf("day");
  return (
    <section className={s.section} ref={section}>
      {notice && <Toast message="Event saved" />}
      <h2>Reminders {rows.length > 0 && <small>{rows.length}</small>}</h2>
      {!rows.length && (
        <p className={s.empty} ref={fallback} tabIndex={-1}>
          <svg
            viewBox="0 0 36 28"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden
          >
            <circle cx="6" cy="7" r="3.6" />
            <path d="M15 7h18" />
            <circle cx="6" cy="21" r="3.6" />
            <path d="M15 21h12" />
          </svg>
          No reminders yet
        </p>
      )}
      {rows.map((work) => {
        const due = india(work.due_at);
        const days = due.clone().startOf("day").diff(today, "days");
        const label =
          days === 0
            ? "[Today,]"
            : days === 1
              ? "[Tomorrow,]"
              : due.year() === today.year()
                ? "ddd, D MMM [·]"
                : "D MMM YYYY [·]";
        const recipient = event.contacts.find((c) => c.id === work.recipient_contact_id);
        const context = recipient && !recipient.is_primary ? recipient.person.full_name + " · " : "";
        return row(
          work,
          event.id,
          event.revision,
          context + due.format(label + " h:mm a"),
          due.isBefore(india(new Date())),
        );
      })}
      {active && (
        <button
          className={s.add}
          disabled={locked}
          onClick={(e) => {
            e.currentTarget.focus();
            add(selection);
          }}
        >
          <FiPlus aria-hidden />
          Add reminder
        </button>
      )}
      {controls}
    </section>
  );
}
