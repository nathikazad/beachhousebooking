import React from "react";
import { type FunctionDraft, validGuests } from "../../../utils/lib/crm/intake";
import { TextAreaField, TextField, FormHint } from "../ui";
import s from "./intake.module.css";

export function FunctionEditor({
  value,
  onChange,
}: {
  value: FunctionDraft;
  onChange: (value: FunctionDraft) => void;
}) {
  const field = (key: keyof FunctionDraft) => ({
    value: value[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange({ ...value, [key]: e.target.value }),
  });
  return (
    <>
      <FormHint>Enter the function name. Leave anything you don’t know blank.</FormHint>
      <div className={s.pair}>
        <TextField label="Function" placeholder="Wedding" required list="function-names" {...field("name")} />
        <TextField
          label="Guests"
          inputMode="numeric"
          placeholder="Unknown"
          error={validGuests(value.guest_count) ? undefined : "Enter a whole number from 0 to 2,147,483,647."}
          {...field("guest_count")}
        />
      </div>
      <datalist id="function-names">
        {["Wedding", "Reception", "Engagement", "Haldi", "Mehendi", "Sangeet"].map((name) => (
          <option key={name}>{name}</option>
        ))}
      </datalist>
      <TextField type="date" max="9999-12-31" label="Date" {...field("event_date")} />
      <div className={s.pair}>
        <TextField type="time" label="Start time (IST)" {...field("start_time")} />
        <TextField type="time" label="End time (IST)" {...field("end_time")} />
      </div>
      <TextAreaField label="Schedule notes · Optional" rows={2} {...field("notes")} />
    </>
  );
}
