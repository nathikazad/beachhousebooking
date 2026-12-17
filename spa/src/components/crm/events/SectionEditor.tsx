import { SourceField } from "../intake/SourceField";
import { validSource, type SourceDraft } from "../../../utils/lib/crm/inquirySource";
import React, { useRef, useState } from "react";
import { parseSectionEdit, type SectionEdit } from "../../../utils/lib/crm/contracts";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { BottomSheet, Button, TextAction, TextField } from "../ui";
import s from "./events.module.css";

export type Section = "inquiry";
type Props = {
  event: EventRecord;
  section: Section;
  save: (edit: SectionEdit) => Promise<"saved" | "stale" | "denied" | "invalid" | "failed">;
  onDismiss: () => void;
  onReload: () => void;
};

const titles = { inquiry: "Edit inquiry details" };

export function SectionEditor({ event: initial, section, save, onDismiss, onReload }: Props) {
  // Validate against the revision the user actually started editing.
  const [event] = useState(initial);
  const [source, setSource] = useState<SourceDraft>({
    channel: event.channel as SourceDraft["channel"],
    referral_source: event.referral_source ?? null,
  });
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [stale, setStale] = useState(false);
  const saving = useRef(false);

  function edit(form: HTMLFormElement) {
    const target = { eventId: event.id, revision: event.revision, section };
    return parseSectionEdit({
      ...target,
      channel: source.channel,
      referral_source: source.referral_source,
      ...Object.fromEntries(new FormData(form)),
      // Inquiry edits replace all fields. Keep the reference from this revision.
      form_number: event.form_number ?? null,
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
      setError("Check your inquiry details.");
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
          {section === "inquiry" && (
            <>
              <TextField
                label="Date received"
                type="date"
                name="received_on"
                required
                defaultValue={event.received_on}
              />
              <SourceField value={source} onChange={setSource} />
              <TextField label="Bride’s name" name="bride_name" defaultValue={event.bride_name ?? ""} />
            </>
          )}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {stale ? (
          <Button onClick={onReload}>Discard edits and reload</Button>
        ) : (
          <Button type="submit" disabled={!validSource(source)} pending={pending}>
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
