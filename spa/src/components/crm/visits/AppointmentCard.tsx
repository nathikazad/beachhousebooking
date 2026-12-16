import React from "react";
import { FiCalendar, FiCheck } from "react-icons/fi";
import moment from "moment-timezone";
import type { Appointment } from "../../../utils/lib/crm/appointments";
import { staffLabel } from "../../../utils/lib/crm/workspace";
import { Button, TextAction } from "../ui";
import s from "./appointments.module.css";

export function AppointmentCard({
  plan,
  disabled,
  onEdit,
  onComplete,
}: {
  plan: Appointment;
  disabled?: boolean;
  onEdit: () => void;
  onComplete: () => void;
}) {
  const time = moment(plan.scheduled_at).tz("Asia/Kolkata");
  return (
    <article className={s.plan}>
      <span>
        <FiCalendar aria-hidden size={17} />
        Scheduled
      </span>
      <time dateTime={plan.scheduled_at}>{time.format("ddd, D MMM YYYY · h:mm a")}</time>
      <p>Scheduled by {staffLabel(plan.scheduler.display_name)}</p>
      {plan.note && <p>{plan.note}</p>}
      <div>
        <TextAction disabled={disabled} onClick={onEdit}>
          Edit visit
        </TextAction>
        <Button disabled={disabled} onClick={onComplete}>
          <FiCheck aria-hidden size={17} />
          Mark complete
        </Button>
      </div>
    </article>
  );
}
