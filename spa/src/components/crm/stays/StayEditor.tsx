import { ViewOriginals } from "../photos/DraftOriginals";
import React, { useEffect, useId, useRef, useState } from "react";
import { FiPlus } from "react-icons/fi";
import {
  Button,
  FormHint,
  Header,
  MobileLayout,
  SegmentedControl,
  TextAction,
  TextAreaField,
  DateTimeRow,
  TextField,
} from "../ui";
import { Modal } from "../ui/feedback";
import { ANSWERS, VENUES } from "../../../utils/lib/crm/functionChoices";
import { CrmInputError } from "../../../utils/lib/crm/contracts";
import {
  requestedStays,
  stayDraft,
  stayInput,
  stayLabel,
  stayWhen,
  type StayAnswer,
  type StayDraft,
} from "../../../utils/lib/crm/stays";
import s from "./stays.module.css";

type Details = { answer: StayAnswer; stays: StayDraft[] };
type Props = Details & {
  name: string;
  eventDate: string;
  onDone: (details: Details) => void;
};

export function StaySummary({ answer, stays }: Details) {
  const active = requestedStays(answer, stays);
  if (!active.length) return null;
  return (
    <ul className={s.summary} aria-label="Overnight stays">
      {active.map((row) => {
        const arrival = stayWhen(row.arrival_date, row.arrival_time);
        const departure = stayWhen(row.departure_date, row.departure_time);
        return (
          <li key={row.key}>
            <strong>{stayLabel(row)}</strong>
            {arrival && <span>Check-in · {arrival}</span>}
            {departure && <span>Check-out · {departure}</span>}
            {row.notes.trim() && <span>{row.notes.trim()}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function StayEditor(props: Props) {
  const [editing, setEditing] = useState(false);
  if (props.answer !== "yes") {
    return props.stays.length ? (
      <FormHint>Stay details kept. Choose Yes to view or edit them.</FormHint>
    ) : null;
  }
  return (
    <>
      <StaySummary answer={props.answer} stays={props.stays} />
      <Button
        tone="secondary"
        onClick={(event) => {
          // Some browsers don't focus tapped buttons. Let Modal capture this opener.
          event.currentTarget.focus({ preventScroll: true });
          setEditing(true);
        }}
      >
        {props.stays.length ? "Edit stay details" : "Add stay details"}
      </Button>
      {editing && <StayForm {...props} onBack={() => setEditing(false)} />}
    </>
  );
}

function StayForm({ name, eventDate, stays, onDone, onBack }: Props & { onBack: () => void }) {
  const [answer, setAnswer] = useState<StayAnswer>("yes");
  const [rows, setRows] = useState(() => (stays.length ? stays : [stayDraft()]));
  const [invalid, setInvalid] = useState<{ key: string; field: string }>();
  const form = useRef<HTMLFormElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const formId = useId();
  const locations = useId();
  const nextRow = useRef<string>();
  useEffect(() => {
    if (invalid) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [invalid]);
  useEffect(() => {
    if (nextRow.current) {
      form.current?.querySelector<HTMLInputElement>(`[data-stay="${nextRow.current}"] input`)?.focus();
      nextRow.current = undefined;
    }
  }, [rows]);

  function validateRows() {
    const kept: StayDraft[] = [];
    for (const row of rows) {
      try {
        if (stayInput(row)) kept.push(row);
      } catch (error) {
        if (!(error instanceof CrmInputError)) throw error;
        return { invalid: { key: row.key, field: error.path }, kept: stays };
      }
    }
    return { kept };
  }

  const hidden = answer !== "yes" ? validateRows() : null;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const result = hidden ?? validateRows();
    if (!hidden && result.invalid) {
      setInvalid(result.invalid);
      return;
    }
    onBack();
    onDone({ answer, stays: result.kept });
  }

  function add() {
    const row = stayDraft();
    nextRow.current = row.key;
    setRows([...rows, row]);
  }

  return (
    <Modal
      className={s.editor}
      initialFocus={title}
      aria-label="Overnight stay"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }}
    >
      <MobileLayout
        header={<Header title="Overnight stay" titleRef={title} onBack={onBack} />}
        bottom={
          <Button form={formId} type="submit">
            Done
          </Button>
        }
      >
        <ViewOriginals />
        <div className={s.context}>
          <span>Function</span>
          {name.trim() || "New function"}
          {eventDate && " · " + stayWhen(eventDate, "")}
        </div>
        <form ref={form} id={formId} className={s.fields} onSubmit={submit}>
          <SegmentedControl
            label="Staying overnight?"
            inline
            options={ANSWERS}
            value={answer}
            onChange={setAnswer}
          />
          {!hidden && (
            <>
              <datalist id={locations}>
                {VENUES.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              {rows.map((row, index) => (
                <StayFields
                  key={row.key}
                  row={row}
                  index={index}
                  locations={locations}
                  error={invalid?.key === row.key ? invalid.field : undefined}
                  onAdd={index === rows.length - 1 ? add : undefined}
                  onChange={(next) => {
                    setInvalid(undefined);
                    setRows(rows.map((item) => (item.key === row.key ? next : item)));
                  }}
                  onRemove={
                    rows.length > 1
                      ? () => {
                          nextRow.current = (rows[index + 1] ?? rows[index - 1]).key;
                          setRows(rows.filter((item) => item.key !== row.key));
                        }
                      : undefined
                  }
                />
              ))}
            </>
          )}
        </form>
        <FormHint>
          {hidden?.invalid
            ? "These edits have an error. Done keeps your previous stay details. Choose Yes to fix your edits."
            : "Times are in India. No and Unsure hide these details and keep them for later."}
        </FormHint>
      </MobileLayout>
    </Modal>
  );
}

function StayFields({
  row,
  index,
  locations,
  error,
  onChange,
  onAdd,
  onRemove,
}: {
  row: StayDraft;
  index: number;
  locations: string;
  error?: string;
  onChange: (row: StayDraft) => void;
  onAdd?: () => void;
  onRemove?: () => void;
}) {
  function field(key: keyof Omit<StayDraft, "key">, message?: string) {
    return {
      value: row[key],
      error: error === key ? message : undefined,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        onChange({ ...row, [key]: e.target.value });
      },
    };
  }
  return (
    <fieldset className={s.fields} data-stay={row.key} aria-label={`Stay ${index + 1}`}>
      {onRemove && (
        <div className={s.heading}>
          <h2>Stay {index + 1}</h2>
          <TextAction danger aria-label={`Remove stay ${index + 1}`} onClick={onRemove}>
            Remove
          </TextAction>
        </div>
      )}
      <TextField
        label="How many people?"
        inputMode="numeric"
        {...field("guest_count", "Enter a whole number from 0 to 2,147,483,647.")}
      />
      <TextField label="Property" list={locations} autoComplete="off" {...field("property")} />
      <DateTimeRow>
        <TextField label="Check-in" type="date" {...field("arrival_date", "Check the arrival date.")} />
        <TextField label="Arrival time" type="time" {...field("arrival_time", "Check the arrival time.")} />
      </DateTimeRow>
      <DateTimeRow>
        <TextField
          label="Check-out"
          type="date"
          {...field("departure_date", "Check-out cannot be before check-in.")}
        />
        <TextField
          label="Departure time"
          type="time"
          {...field("departure_time", "Choose a time after check-in.")}
        />
      </DateTimeRow>
      {onAdd && (
        <Button tone="secondary" onClick={onAdd}>
          <FiPlus aria-hidden />
          Add another property
        </Button>
      )}
      <TextAreaField label="Stay notes" rows={2} {...field("notes")} />
    </fieldset>
  );
}
