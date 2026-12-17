import React from "react";
import { FiCalendar, FiCheck } from "react-icons/fi";
import moment from "moment-timezone";
import type { Appointment } from "../../../utils/lib/crm/appointments";
import { staffLabel } from "../../../utils/lib/crm/workspace";
import { Button, TextAction } from "../ui";
import s from "./appointments.module.css";

export function AppointmentCard({
  plan,
  selectedRef,
  disabled,
  onEdit,
  onComplete,
}: {
  plan: Appointment;
  selectedRef?: React.RefObject<HTMLElement>;
  disabled?: boolean;
  onEdit: () => void;
  onComplete: () => void;
}) {
  const time = moment(plan.scheduled_at).tz("Asia/Kolkata").format("ddd, D MMM YYYY · h:mm a");
  const note = plan.note && <p>{plan.note}</p>;
  return (
    <article
      className={s.plan}
      ref={selectedRef}
      tabIndex={selectedRef ? -1 : undefined}
      aria-current={selectedRef ? "true" : undefined}
      aria-label={selectedRef ? "Selected visit, " + time : undefined}
    >
      <span>
        <FiCalendar aria-hidden size={17} />
        {selectedRef ? "Selected visit" : "Scheduled"}
      </span>
      <time dateTime={plan.scheduled_at}>{time}</time>
      <p>Scheduled by {staffLabel(plan.scheduler.display_name)}</p>
      {!selectedRef && note}
      <div>
        <TextAction disabled={disabled} onClick={onEdit}>
          Edit visit
        </TextAction>
        <Button disabled={disabled} onClick={onComplete}>
          <FiCheck aria-hidden size={17} />
          Mark complete
        </Button>
      </div>
      {/* A long note must not separate the selected time from its actions. */}
      {selectedRef && note}
    </article>
  );
}
