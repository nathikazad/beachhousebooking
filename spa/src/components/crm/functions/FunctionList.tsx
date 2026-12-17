import { StaySummary } from "../stays/StayEditor";
import { SERVICES, serviceLine } from "../../../utils/lib/crm/functionChoices";
import { india } from "../../../utils/lib/crm/today";
import React from "react";
import { FiCalendar, FiClock, FiEdit2, FiMapPin, FiPlus, FiRefreshCw, FiUsers } from "react-icons/fi";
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
  const card = React.useRef<HTMLLIElement>(null);
  // On tab return the availability controls disappear until the fresh read
  // finishes. Preserve their space without leaving stale actions on screen.
  React.useLayoutEffect(() => {
    const el = card.current;
    if (el && availability?.data && el.offsetHeight) {
      el.style.setProperty("--saved-height", el.offsetHeight + "px");
    }
  }, [availability?.data]);
  const linked = availability?.linkedPeriods?.[item.key];
  const bookingGuests = availability?.bookingGuests?.[item.key];
  const guests = linked?.guests?.toString() ?? item.guest_count;
  const schedule = availability && scheduleParts(item, "card");
  if (linked && schedule) {
    const start = india(linked.start);
    const end = india(linked.end);
    const date = "ddd, D MMM YYYY";
    schedule.date = start.format(date) + (start.isSame(end, "day") ? "" : " – " + end.format(date));
    schedule.time = start.format("h:mm a") + " – " + end.format("h:mm a") + " IST";
  }
  return (
    <li
      ref={card}
      className={s.card}
      data-saved={availability ? "" : undefined}
      data-refreshing={availability && availability.data === undefined ? "" : undefined}
    >
      <div className={s.title}>
        <span aria-hidden>{number}</span>
        <h3 tabIndex={availability ? -1 : undefined}>
          {item.name.trim() || "Function name required"}
        </h3>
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
      {!availability && (
        <p>
          <FiCalendar aria-hidden />
          {scheduleLabel(item)}
        </p>
      )}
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
          {linked && <p>Schedule from the linked reservation</p>}
        </>
      )}
      <div className={s.details}>
        <p>
          <FiMapPin aria-hidden />
          {(linked?.venues ?? item.choices.venues).join(", ") || "Venue pending"}
        </p>
        <p>
          <FiUsers aria-hidden />
          {guests === "" ? "Guests pending" : guests + (guests === "1" ? " guest" : " guests")}
        </p>
      </div>
      {bookingGuests !== undefined && String(bookingGuests) !== guests && (
        <p>
          Booking lists {bookingGuests} {bookingGuests === 1 ? "guest" : "guests"}.
        </p>
      )}
      {(!availability || SERVICES.some(({ key }) => item.choices[key] !== null)) && (
        <p className={s.note}>{serviceLine(item.choices)}</p>
      )}
      {item.choices.service_notes && <p className={s.note}>Service notes · {item.choices.service_notes}</p>}
      <StaySummary answer={item.choices.stay_requested} stays={item.stays ?? []} />
      {availability && <FunctionAvailability item={item} {...availability} />}
    </li>
  );
}

export function FunctionList({ value, onAdd, onEdit, pending, availability }: Props) {
  return (
    <section className={s.list} aria-label="Functions" data-saved={availability ? "" : undefined}>
      {value.length ? (
        <>
          <div className={s.listHeading}>
            <h2>
              {value.length} {value.length === 1 ? "function" : "functions"}
              {!value.some((item) => availability?.linkedPeriods?.[item.key]) && " · " + functionPeriod(value)}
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
        <Button tone={availability && value.length ? "secondary" : "primary"} disabled={pending} onClick={onAdd}>
          {availability && value.length > 0 && <FiPlus aria-hidden />}
          Add function
        </Button>
      )}
    </section>
  );
}
