import React, { useRef, useState } from "react";
import { CrmInputError, parseSectionEdit, type SectionEdit } from "../../../utils/lib/crm/contracts";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { BottomSheet, Button, FormHint, SelectField, TextAction, TextAreaField, TextField } from "../ui";
import s from "./events.module.css";

export type Section = SectionEdit["section"];
type FunctionFields = {
  key: string;
  name: string;
  event_date: string;
  start_time: string;
  end_time: string;
  guest_count: string;
  notes: string;
};
type Props = {
  event: EventRecord;
  section: Section;
  FunctionEditor: React.ComponentType<{ value: FunctionFields; onChange: (value: FunctionFields) => void }>;
  save: (edit: SectionEdit) => Promise<"saved" | "stale" | "denied" | "invalid" | "failed">;
  onDismiss: () => void;
  onReload: () => void;
};

const titles = { contact: "Edit contact", inquiry: "Edit inquiry details", function: "Edit first function" };

export function SectionEditor({ event, section, FunctionEditor, save, onDismiss, onReload }: Props) {
  const first = event.functions[0];
  const contact = event.contacts[0];
  const [fn, setFn] = useState<FunctionFields>(() => ({
    key: first.id,
    name: first.name,
    event_date: first.event_date ?? "",
    start_time: first.start_time?.slice(0, 5) ?? "",
    end_time: first.end_time?.slice(0, 5) ?? "",
    guest_count: first.guest_count?.toString() ?? "",
    notes: first.notes ?? "",
  }));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [stale, setStale] = useState(false);
  const saving = useRef(false);

  function edit(form: HTMLFormElement) {
    const target = { eventId: event.id, revision: event.revision, section };
    if (section === "function") {
      const { key, guest_count, ...fields } = fn;
      const count = guest_count.trim();
      if (count && !/^\d+$/.test(count)) throw new CrmInputError("guest_count");
      return parseSectionEdit({
        ...target,
        child_id: key,
        ...fields,
        guest_count: count ? Number(count) : null,
      });
    }
    return parseSectionEdit({
      ...target,
      ...Object.fromEntries(new FormData(form)),
      ...(section === "contact" && { child_id: contact.id }),
    });
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving.current || stale) return;
    setError("");
    let input: SectionEdit;
    try {
      input = edit(e.currentTarget);
    } catch (err) {
      setError(
        err instanceof CrmInputError && err.path === "phone"
          ? "Enter a valid mobile number."
          : "Check your entries. Names can’t be blank and guests must be a whole number.",
      );
      return;
    }
    saving.current = true;
    setPending(true);
    try {
      const result = await save(input);
      if (result === "saved") return onReload();
      if (result === "stale") {
        setStale(true);
        setError("This event changed. Copy any edits you want to keep before reloading the saved record.");
      } else if (result === "denied") setError("Couldn’t verify your access. Try again.");
      else if (result === "invalid") setError("Check your entries and try again.");
      else setError("Couldn’t confirm the save. Your edits are here. Try again.");
    } catch {
      setError("Couldn’t confirm the save. Your edits are here. Try again.");
    } finally {
      setPending(false);
      saving.current = false;
    }
  }

  return (
    <BottomSheet title={titles[section]} open pending={pending} onDismiss={onDismiss}>
      <form onSubmit={submit} className={s.editor}>
        <fieldset disabled={pending}>
          {section === "function" && <FunctionEditor value={fn} onChange={setFn} />}
          {section === "contact" && (
            <>
              <FormHint>Changes apply to this event only.</FormHint>
              <TextField
                label="Full name"
                name="full_name"
                defaultValue={contact.person.full_name}
                autoComplete="off"
                required
              />
              <TextField
                label="Mobile number"
                type="tel"
                name="phone"
                defaultValue={contact.person.phone_e164}
                autoComplete="off"
                required
              />
              <TextField
                label="Relationship or role"
                name="relationship"
                defaultValue={contact.relationship ?? ""}
              />
              <TextField
                label="What are they handling?"
                name="responsibilities"
                defaultValue={contact.responsibilities ?? ""}
              />
            </>
          )}
          {section === "inquiry" && (
            <>
              <TextField
                label="Date received"
                type="date"
                name="received_on"
                required
                defaultValue={event.received_on}
              />
              <SelectField label="Channel" name="channel" defaultValue={event.channel}>
                <option value="call">Call</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="walk_in">Walk-in</option>
                <option value="other">Other</option>
              </SelectField>
              <TextField
                label="Referral source"
                name="referral_source"
                defaultValue={event.referral_source ?? ""}
              />
              <TextField label="Form number" name="form_number" defaultValue={event.form_number ?? ""} />
              <TextField label="Bride’s name" name="bride_name" defaultValue={event.bride_name ?? ""} />
              <TextAreaField label="Notes" name="notes" rows={3} defaultValue={event.notes ?? ""} />
            </>
          )}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {stale ? (
          <Button onClick={onReload}>Discard edits and reload</Button>
        ) : (
          <Button type="submit" pending={pending}>
            {pending ? "Saving…" : "Save changes"}
          </Button>
        )}
        <TextAction disabled={pending} onClick={onDismiss}>
          Cancel
        </TextAction>
      </form>
    </BottomSheet>
  );
}
