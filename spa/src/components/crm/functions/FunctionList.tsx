import { StaySummary } from "../stays/StayEditor";
import { serviceLine } from "../../../utils/lib/crm/functionChoices";
import React from "react";
import { FiCalendar, FiEdit2, FiMapPin, FiUsers } from "react-icons/fi";
import { Button, TextAction } from "../ui";
import {
  functionPeriod,
  orderFunctions,
  scheduleLabel,
  type FunctionDraft,
} from "../../../utils/lib/crm/functions";
import s from "./functions.module.css";

export type FunctionItem = FunctionDraft;

type Props = {
  value: readonly FunctionItem[];
  onEdit?: (item: FunctionItem) => void;
  onAdd?: () => void;
  pending?: boolean;
};

function FunctionRow({
  item,
  number,
  onEdit,
  pending,
}: Pick<Props, "onEdit" | "pending"> & { item: FunctionItem; number: number }) {
  return (
    <li className={s.card}>
      <div className={s.title}>
        <span>{number}</span>
        <h3>{item.name.trim() || "Function name required"}</h3>
        {onEdit && (
          <TextAction
            disabled={pending}
            aria-label={
              item.name.trim()
                ? `Edit ${item.name}, function ${number}`
                : `Edit function ${number} · Name required`
            }
            onClick={() => onEdit(item)}
          >
            <FiEdit2 aria-hidden />
            Edit
          </TextAction>
        )}
      </div>
      <p>
        <FiCalendar aria-hidden />
        {scheduleLabel(item)}
      </p>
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
      <p className={s.note}>{serviceLine(item.choices)}</p>
      {item.choices.service_notes && <p className={s.note}>Service notes · {item.choices.service_notes}</p>}
      <StaySummary answer={item.choices.stay_requested} stays={item.stays ?? []} />
      {item.notes && <p className={s.note}>{item.notes}</p>}
    </li>
  );
}

export function FunctionList({ value, onAdd, onEdit, pending }: Props) {
  return (
    <section className={s.list} aria-label="Functions">
      {value.length ? (
        <>
          <h2>
            {value.length} {value.length === 1 ? "function" : "functions"} · {functionPeriod(value)}
          </h2>
          <ol>
            {orderFunctions(value).map((item, i) => (
              <FunctionRow key={item.key} item={item} number={i + 1} onEdit={onEdit} pending={pending} />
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
