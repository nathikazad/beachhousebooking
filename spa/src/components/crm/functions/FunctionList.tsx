import { StaySummary } from "../stays/StayEditor";
import { serviceLine } from "../../../utils/lib/crm/functionChoices";
import React from "react";
import { FiCalendar, FiClock, FiEdit2, FiMapPin, FiRefreshCw, FiUsers } from "react-icons/fi";
import { Button, TextAction } from "../ui";
import { FunctionAvailability, type AvailabilityView } from "./FunctionAvailability";
import {
  functionPeriod,
  orderFunctions,
  scheduleLabel,
  scheduleParts,
  type FunctionDraft,
} from "../../../utils/lib/crm/functions";
import s from "./functions.module.css";

export type FunctionItem = FunctionDraft;

type Props = {
  value: readonly FunctionItem[];
  onEdit?: (item: FunctionItem) => void;
  onAdd?: () => void;
  pending?: boolean;
  availability?: AvailabilityView;
};

function FunctionRow({
  item,
  number,
  onEdit,
  pending,
  availability,
}: Pick<Props, "onEdit" | "pending" | "availability"> & { item: FunctionItem; number: number }) {
  const schedule = availability && scheduleParts(item);
  return (
    <li className={s.card} data-saved={availability ? "" : undefined}>
      <div className={s.title}>
        <span>{number}</span>
        <h3>{item.name}</h3>
        {onEdit && (
          <TextAction
            disabled={pending}
            aria-label={`Edit ${item.name}, function ${number}`}
            onClick={() => onEdit(item)}
          >
            <FiEdit2 aria-hidden />
            Edit
          </TextAction>
        )}
      </div>
      {!availability && (
        <p>
          <FiCalendar aria-hidden />
          {scheduleLabel(item)}
        </p>
      )}
      <div className={s.details}>
        <p>
          <FiMapPin aria-hidden />
          {item.choices.venues.join(", ") || "Venue pending"}
        </p>
        <p>
          <FiUsers aria-hidden />
          {item.guest_count === ""
            ? "Guests pending"
            : item.guest_count + (item.guest_count === "1" ? " guest" : " guests")}
        </p>
      </div>
      {availability && schedule && (
        <>
          <p>
            <FiCalendar aria-hidden />
            {schedule.date}
          </p>
          <p>
            <FiClock aria-hidden />
            {schedule.time}
          </p>
          <FunctionAvailability item={item} data={availability.data} />
        </>
      )}
      <p className={s.note}>{serviceLine(item.choices)}</p>
      {item.choices.service_notes && <p className={s.note}>Service notes · {item.choices.service_notes}</p>}
      <StaySummary answer={item.choices.stay_requested} stays={item.stays ?? []} />
      {item.notes && <p className={s.note}>{item.notes}</p>}
    </li>
  );
}

export function FunctionList({ value, onAdd, onEdit, pending, availability }: Props) {
  return (
    <section className={s.list} aria-label="Functions">
      {value.length ? (
        <>
          <div className={s.listHeading}>
            <h2>
              {value.length} {value.length === 1 ? "function" : "functions"} · {functionPeriod(value)}
            </h2>
            {availability && (
              <TextAction
                aria-label="Refresh availability"
                onClick={availability.refresh}
                disabled={!availability.refresh}
              >
                <FiRefreshCw aria-hidden />
              </TextAction>
            )}
          </div>
          <ol>
            {orderFunctions(value).map((item, i) => (
              <FunctionRow
                key={item.key}
                item={item}
                number={i + 1}
                onEdit={onEdit}
                pending={pending}
                availability={availability}
              />
            ))}
          </ol>
        </>
      ) : (
        <>
          <h2>What’s planned?</h2>
          <p>Add at least one function. Each can have its own date, time and guest count.</p>
        </>
      )}
      {onAdd && (
        <Button disabled={pending} onClick={onAdd}>
          Add function
        </Button>
      )}
    </section>
  );
}
