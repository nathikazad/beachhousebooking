import { FunctionEditor } from "../intake/FunctionEditor";
import type { FunctionDraft } from "../../../utils/lib/crm/intake";
import { channelLabels } from "../../../utils/lib/crm/labels";
import React, { useRef, useState } from "react";
import { CrmInputError, parseSectionEdit, type SectionEdit } from "../../../utils/lib/crm/contracts";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { BottomSheet, Button, SelectField, TextAction, TextField } from "../ui";
import s from "./events.module.css";

export type Section = Exclude<SectionEdit["section"], "contact">;
type Props = {
  event: EventRecord;
  section: Section;
  save: (edit: SectionEdit) => Promise<"saved" | "stale" | "denied" | "invalid" | "failed">;
  onDismiss: () => void;
  onReload: () => void;
};

const titles = { inquiry: "Edit inquiry details", function: "Edit first function" };

export function SectionEditor({ event: initial, section, save, onDismiss, onReload }: Props) {
  // Validate against the revision the user actually started editing.
  const [event] = useState(initial);
  const first = event.functions[0];
  const [fn, setFn] = useState<FunctionDraft>(() => ({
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
    });
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving.current || stale) return;
    setError("");
    let input: SectionEdit;
    try {
      input = edit(e.currentTarget);
    } catch {
      setError("Check your entries. Names can’t be blank and guests must be a whole number.");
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
                {Object.entries(channelLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </SelectField>
              <TextField
                label="Referral source"
                name="referral_source"
                defaultValue={event.referral_source ?? ""}
              />
              <TextField label="Form number" name="form_number" defaultValue={event.form_number ?? ""} />
              <TextField label="Bride’s name" name="bride_name" defaultValue={event.bride_name ?? ""} />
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
