import React, { useContext, useEffect, useId, useState } from "react";
import moment from "moment-timezone";
import { FiCalendar, FiChevronLeft, FiChevronRight } from "react-icons/fi";
import {
  dateStatuses,
  functionDate,
  functionDateLabel,
  knownMonth,
  monthLabel,
  type FunctionDate,
} from "../../../utils/lib/crm/functionDate";
import { withFunctionDate, type FunctionDraft } from "../../../utils/lib/crm/functions";
import { india } from "../../../utils/lib/crm/today";
import { BottomSheet, SegmentedControl, TextAction, useDirectSheetBack } from "../ui";
import { ModalVisibility } from "../ui/feedback";
import ui from "../ui/ui.module.css";
import s from "./functionDate.module.css";

type FieldProps = {
  value: FunctionDraft;
  disabled?: boolean;
  onChange: (draft: FunctionDraft) => void;
};

export function FunctionDateField({ value, disabled, onChange }: FieldProps) {
  const [open, setOpen] = useState(false);
  useDirectSheetBack(open, setOpen);
  const description = useId();
  const visible = useContext(ModalVisibility);
  const blank = !value.event_date && value.event_month === undefined;
  useEffect(() => {
    if (disabled || !visible) setOpen(false);
  }, [disabled, visible]);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        className={ui.field + " " + s.field}
        data-date-status={blank ? "empty" : functionDate(value).kind}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Date"
        aria-describedby={description}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      >
        <span>Date</span>
        <span id={description} data-empty={blank || undefined}>
          {blank ? "Choose date" : knownMonth(value) ? functionDateLabel(value) : "Not decided"}
          <FiCalendar aria-hidden />
        </span>
      </button>
      {open && !disabled && visible && (
        <FunctionDatePicker
          value={value}
          onCancel={() => setOpen(false)}
          onDone={(date) => {
            onChange(withFunctionDate(value, date));
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

type PickerProps = {
  value: FunctionDraft;
  onCancel: () => void;
  onDone: (date: FunctionDate) => void;
};

// Opening or paging the calendar never chooses a day. Only Done writes to the
// outer draft, so dismissal also preserves times when trying another mode.
function FunctionDatePicker({ value, onCancel, onDone }: PickerProps) {
  const initial = functionDate(value);
  const [mode, setMode] = useState<FunctionDate["kind"]>(
    !value.event_date && value.event_month === undefined ? "exact" : initial.kind,
  );
  const [day, setDay] = useState(value.event_date);
  const [month, setMonth] = useState(knownMonth(value));
  const [cursor, setCursor] = useState(() => knownMonth(value) ?? india(new Date()).format("YYYY-MM"));
  const year = cursor.slice(0, 4);
  const calendar = moment.utc(cursor, "YYYY-MM", true);
  const exact = mode === "exact";
  const unit = exact ? "month" : "year";
  const selection: FunctionDate | undefined =
    mode === "undecided"
      ? { kind: "undecided" }
      : exact
        ? day.startsWith(cursor) ? { kind: "exact", day } : undefined
        : month?.startsWith(year) ? { kind: "month", month } : undefined;

  function choose(next: string) {
    if (exact) setDay(next);
    setMonth(next.slice(0, 7));
    setCursor(next.slice(0, 7));
  }

  return (
    <BottomSheet
      open
      title="Function date"
      cancelLabel="Cancel"
      onDismiss={onCancel}
      headerAction={
        <TextAction disabled={!selection} onClick={() => selection && onDone(selection)}>
          Done
        </TextAction>
      }
    >
      <div className={s.modes}>
        <SegmentedControl label="Date status" value={mode} options={dateStatuses} onChange={setMode} />
      </div>
      {mode === "undecided" ? (
        <p className={s.helper}>You can add a date later in Event details.</p>
      ) : (
        <>
          <div className={s.pager}>
            <button
              type="button"
              aria-label={"Previous " + unit}
              disabled={exact ? cursor === "0001-01" : year === "0001"}
              onClick={() => setCursor(calendar.clone().subtract(1, unit).format("YYYY-MM"))}
            >
              <FiChevronLeft aria-hidden />
            </button>
            <strong aria-live="polite">{exact ? monthLabel(cursor) : year}</strong>
            <button
              type="button"
              aria-label={"Next " + unit}
              disabled={exact ? cursor === "9999-12" : year === "9999"}
              onClick={() => setCursor(calendar.clone().add(1, unit).format("YYYY-MM"))}
            >
              <FiChevronRight aria-hidden />
            </button>
          </div>
          <div
            className={exact ? s.days : s.months}
            role="group"
            aria-label={exact ? "Choose a day" : "Choose a month"}
            onKeyDown={(e) => moveFocus(e, exact ? 7 : 3)}
          >
            {exact && "SMTWTFS".split("").map((letter, i) => <small key={i} aria-hidden>{letter}</small>)}
            {Array.from({ length: exact ? calendar.daysInMonth() : 12 }, (_, i) => {
              const cell = exact ? calendar.clone().date(i + 1) : calendar.clone().month(i);
              const key = cell.format(exact ? "YYYY-MM-DD" : "YYYY-MM");
              const selected = key === (exact ? day : month);
              return (
                <button
                  type="button"
                  key={key}
                  tabIndex={selected || (!selection && !i) ? 0 : -1}
                  style={exact && !i ? { gridColumnStart: calendar.day() + 1 } : undefined}
                  aria-pressed={selected}
                  aria-label={cell.format(exact ? "dddd, D MMMM YYYY" : "MMMM YYYY")}
                  onClick={() => choose(key)}
                >
                  <span>{cell.format(exact ? "D" : "MMM")}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </BottomSheet>
  );
}

function moveFocus(e: React.KeyboardEvent<HTMLDivElement>, columns: number) {
  const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
  const i = buttons.indexOf(e.target as HTMLButtonElement);
  const next: Record<string, number> = {
    ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - columns, ArrowDown: i + columns,
    Home: 0, End: buttons.length - 1,
  };
  if (i >= 0 && Object.hasOwn(next, e.key)) {
    e.preventDefault();
    buttons[next[e.key]]?.focus();
  }
}
