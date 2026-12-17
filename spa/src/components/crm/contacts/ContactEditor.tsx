import { contactLabels, personLabel } from "../../../utils/lib/crm/labels";
import React, { useId, useRef, useState } from "react";
import {
  type ContactDraft,
  type ContactEdit,
  mobile,
  newContact,
  validContact,
} from "../../../utils/lib/crm/contactDraft";
import type { Candidate, ContactResult } from "../../../utils/lib/crm/contacts";
import { BottomSheet, Button, FormHint, SelectField, TextAction } from "../ui";
import { ContactFields, ContactScreen } from "./controls";
import s from "./contacts.module.css";

export type Reminder = { key: string; label: string };
type Choice = { reviewed: Candidate[]; person_id: string | null };
type Props = {
  contacts: ContactDraft[];
  initial?: ContactDraft;
  onBack: () => void;
} & (
  | { reminders?:never; onSave: (edit: ContactEdit) => void; onReload?: never }
  | { reminders: Reminder[]; onSave: (edit: ContactEdit, choice?: Choice) => Promise<ContactResult>; onReload: () => void }
);

export function ContactEditor({ contacts, initial, reminders = [], onBack, onSave, onReload }: Props) {
  const [person, setPerson] = useState(initial ?? newContact);
  const [attempted, setAttempted] = useState(false);
  const [remove, setRemove] = useState(false);
  const [recipients, setRecipients] = useState<Record<string, string>>({});
  const [matches, setMatches] = useState<Candidate[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const busy = useRef(false);
  const form = useId();
  const fields = useRef<HTMLFieldSetElement>(null);
  const primary = contacts.find((c) => c.is_primary)!;
  const contactLabel = contactLabels(contacts);
  const adding = !initial;
  const canRemove = initial && !initial.is_primary;
  const complete = reminders.every((r) => !!recipients[r.key]);

  async function submit(edit: ContactEdit, choice?: Choice) {
    if (busy.current || stale) return;
    if (edit.kind === "save" && !validContact(edit.person)) {
      setAttempted(true);
      fields.current
        ?.querySelector<HTMLInputElement>(
          !edit.person.full_name.trim()
            ? 'input[name="full_name"]'
            : !mobile(edit.person.phone)
              ? 'input[name="phone"]'
              : 'input[name="relationship"]',
        )
        ?.focus();
      return;
    }
    setError("");
    busy.current = true;
    setPending(true);
    try {
      const result = await onSave(edit, choice);
      if (result && "matches" in result) {
        setMatches(result.matches.length ? result.matches : undefined);
        if (!result.matches.length) setError("The matches changed. Check the number and save again.");
      }
    } catch (e) {
      if (e === "stale") {
        setStale(true);
        setError(
          "This event changed. A previous save may have worked. Copy any edits you need, then reload to check.",
        );
      } else if (e === "denied") setError("Couldn’t verify access. Try again.");
      else if (e === "invalid")
        setError("Check the contact and follow-up details. This person may already be on the event.");
      else setError("Couldn’t confirm the save. Your changes are here. Try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const save = (choice?: Choice) => void submit({ kind: "save", person }, choice);
  const feedback = error && (
    <div role="alert" className={s.error}>
      {error}
      {stale && onReload && <TextAction onClick={onReload}>Reload event</TextAction>}
    </div>
  );
  return (
    <ContactScreen
      title={adding ? "Add contact" : "Edit contact"}
      onBack={pending ? undefined : onBack}
      bottom={
        <>
          {!remove && !matches && feedback}
          <Button pending={pending} disabled={stale} onClick={() => save()}>
            Save
          </Button>
        </>
      }
    >
      <fieldset
        ref={fields}
        className={s.stack}
        disabled={pending || stale}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            save();
          }
        }}
      >
        <ContactFields form={form} value={person} onChange={setPerson} showErrors={attempted} />
        {adding && (
          <FormHint>{primary.full_name} stays the primary contact. You can change this later.</FormHint>
        )}
        {onReload && !adding && <FormHint>Corrections apply to this event only.</FormHint>}
        {canRemove && (
          <>
            <Button
              tone="secondary"
              aria-pressed={person.is_primary}
              onClick={() => setPerson({ ...person, is_primary: !person.is_primary })}
            >
              {person.is_primary ? "Keep " + primary.full_name + " as primary" : "Make primary"}
            </Button>
            <FormHint>
              {person.is_primary
                ? person.full_name +
                  " will be primary when you save. " +
                  primary.full_name +
                  " will stay on this event."
                : "The current primary will stay on this event."}
            </FormHint>
            <div className={s.center}>
              <TextAction
                danger
                onClick={() => {
                  setError("");
                  setRemove(true);
                }}
              >
                Remove from event
              </TextAction>
            </div>
          </>
        )}
      </fieldset>
      {canRemove && (
        <BottomSheet
          open={remove}
          title={"Remove " + initial.full_name + "?"}
          pending={pending}
          onDismiss={() => {
            if (!stale) setError("");
            setRemove(false);
          }}
        >
          <FormHint>
            Only this event will change.{" "}
            {reminders.length > 0
              ? "Choose a new recipient for every open follow-up. Dates and assignees stay the same."
              : onReload ? "Past follow-ups will stay in the history." : "This contact will be removed from the draft."}
          </FormHint>
          {reminders.map(({ key, label }) => (
            <SelectField
              form={form}
              key={key}
              disabled={pending || stale}
              label={label}
              value={recipients[key] ?? ""}
              onChange={(e) => setRecipients({ ...recipients, [key]: e.target.value })}
            >
              <option value="" disabled>
                Choose recipient
              </option>
              {contacts
                .filter((c) => c.key !== initial.key)
                .map((c) => (
                  <option key={c.key} value={c.key}>
                    {contactLabel(c.key)}
                    {c.relationship && " · " + c.relationship}
                    {c.is_primary && " · Primary"}
                  </option>
                ))}
            </SelectField>
          ))}
          {feedback}
          <Button
            tone="danger"
            pending={pending}
            disabled={stale || !complete}
            onClick={() => void submit({ kind: "remove", key: initial.key, recipients })}
          >
            {reminders.length ? "Move follow-ups and remove" : "Confirm removal"}
          </Button>
        </BottomSheet>
      )}
      <BottomSheet
        open={!!matches}
        title="Who uses this number?"
        pending={pending}
        onDismiss={() => {
          if (!stale) setError("");
          setMatches(undefined);
        }}
      >
        <FormHint>Choose an existing person or add someone else with the same number.</FormHint>
        {matches?.map((m) => {
          const linked = contacts.some((c) => c.existing_person_id === m.id);
          return (
            <Button
              key={m.id}
              tone="secondary"
              disabled={linked || pending || stale}
              onClick={() => save({ reviewed: matches, person_id: m.id })}
            >
              {personLabel(m, matches)}
              {linked ? " · Already on event" : " · Use this person"}
            </Button>
          );
        })}
        {feedback}
        {matches && (
          <Button
            pending={pending}
            disabled={stale}
            onClick={() => save({ reviewed: matches, person_id: null })}
          >
            Add {person.full_name} as a different person
          </Button>
        )}
      </BottomSheet>
    </ContactScreen>
  );
}
