import React, { useEffect, useId, useRef, useState } from "react";
import {
  canUpdate,
  matchContacts,
  resolvePeople,
  type MatchContact,
  type MatchDecision,
  type MatchedEvent,
  type MatchedPerson,
  type Matches,
  type PersonChoice,
} from "../../../utils/lib/crm/matching";
import { Button, Header, MobileLayout, PersonRow, TextAction } from "../ui";
import s from "./match.module.css";

type Props = {
  contacts: MatchContact[];
  matches: Matches;
  functions: { name: string; event_date?: string | null }[];
  onBack: () => void;
  onCorrect: (key: string) => void;
  onContinue: (choice: MatchDecision) => void;
};

const calendar = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
function date(value?: string | null) {
  return value ? calendar.format(new Date(value)) : "Date unknown";
}

function PersonChoices({
  contact,
  candidates,
  choices,
  onChoose,
  onCorrect,
}: {
  contact: MatchContact;
  candidates: MatchedPerson[];
  choices: PersonChoice[];
  onChoose: (choice: PersonChoice) => void;
  onCorrect: () => void;
}) {
  const group = useId();
  const choice = choices.find((c) => c.key === contact.key);
  const initials = contact.full_name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
  return (
    <fieldset className={s.group}>
      <legend className={s.hidden}>Who is {contact.full_name}?</legend>
      <PersonRow
        name={contact.full_name}
        initials={initials}
        detail={"•••• •••" + contact.phone.slice(-3)}
        caption={<TextAction onClick={onCorrect}>Check phone number</TextAction>}
      />
      {candidates.map((person) => {
        const used = choices.some(
          (c) => c.key !== contact.key && c.kind === "existing" && c.personId === person.id,
        );
        return (
          <label key={person.id} className={s.choice}>
            <input
              type="radio"
              name={group}
              disabled={used}
              checked={choice?.kind === "existing" && choice.personId === person.id}
              onChange={() => onChoose({ key: contact.key, kind: "existing", personId: person.id })}
            />
            <span>
              Use {person.name}
              {candidates.filter((p) => p.name === person.name).length > 1 && " · " + person.id.slice(0, 6)}
              {used && " (already chosen)"}
            </span>
          </label>
        );
      })}
      <label className={s.choice}>
        <input
          type="radio"
          name={group}
          checked={choice?.kind === "new"}
          onChange={() => onChoose({ key: contact.key, kind: "new" })}
        />
        Add {contact.full_name} as a different person
      </label>
    </fieldset>
  );
}

function EventDetails({ event, matches }: { event: MatchedEvent; matches: Matches }) {
  return (
    <span className={s.details}>
      <span className={s.muted}>Existing event · {event.owner}</span>
      <strong>
        {event.primary}
        {matches.events.length > 1 && " · " + event.id.slice(0, 6)}
      </strong>
      {event.functions.map((fn, i) => (
        <span key={i}>
          {fn.name} · {date(fn.date)} · {fn.venues.join(", ") || "Venue unknown"}
        </span>
      ))}
      <span className={s.muted}>
        Matched{" "}
        {event.people
          .map((link) => {
            const person = matches.people.find((p) => p.id === link.id)!;
            const name = matches.people.some(
              (p) => p.id !== person.id && p.phone === person.phone && p.name === person.name,
            )
              ? person.name + " · " + person.id.slice(0, 6)
              : person.name;
            return link.relationship ? name + " (" + link.relationship + ")" : name;
          })
          .join(", ")}
      </span>
      {!canUpdate(event) && <strong>{event.stage === "lost" ? "Lost" : "Converted"} · Closed</strong>}
    </span>
  );
}

// A changed lookup must never inherit a selection from an earlier review.
export function MatchReview(props: Props) {
  return <Review key={props.matches.snapshot} {...props} />;
}

function Review({ contacts, matches, functions, onBack, onCorrect, onContinue }: Props) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);
  const [choices, setChoices] = useState<PersonChoice[]>([]);
  const [target, setTarget] = useState<MatchedEvent>();
  const group = useId();
  const normalized = matchContacts(contacts);
  const people = resolvePeople(normalized, matches, choices);
  function proceed(event: MatchDecision["event"]) {
    if (people) onContinue({ snapshot: matches.snapshot, people, event });
  }
  return (
    <MobileLayout header={<Header title="Number already saved" titleRef={title} onBack={onBack} />}>
      <h2 className={s.title}>Is this the same event?</h2>
      <p className={s.hint}>
        Confirm who’s using each saved number. Then choose an event or start a separate one.
      </p>
      {normalized.map((contact) => {
        const candidates = matches.people.filter((p) => p.phone === contact.phone);
        return candidates.length ? (
          <PersonChoices
            key={contact.key}
            contact={contact}
            candidates={candidates}
            choices={choices}
            onCorrect={() => onCorrect(contact.key)}
            onChoose={(choice) => setChoices((prev) => [...prev.filter((c) => c.key !== choice.key), choice])}
          />
        ) : null;
      })}
      {matches.events.length > 0 && (
        <fieldset className={s.group}>
          <legend className={s.legend}>Which event?</legend>
          {matches.events.map((event) => (
            <label key={event.id} className={s.choice}>
              <input
                type="radio"
                name={group}
                disabled={!canUpdate(event)}
                checked={target?.id === event.id}
                onChange={() => setTarget(event)}
              />
              <EventDetails event={event} matches={matches} />
            </label>
          ))}
        </fieldset>
      )}
      <div className={s.summary}>
        <span className={s.muted}>Details you just added</span>
        {functions.map((fn, i) => (
          <span key={i}>
            {fn.name} · {date(fn.event_date)}
          </span>
        ))}
      </div>
      {matches.events.some(canUpdate) && (
        <>
          <p className={s.hint}>
            Add these functions, contacts and follow-ups. Keep the owner, primary contact, notes and budget.
            Save new details in history.
          </p>
          <Button
            disabled={!people || !target}
            onClick={() =>
              target && proceed({ kind: "update", eventId: target.id, revision: target.revision })
            }
          >
            Update existing event
          </Button>
        </>
      )}
      <Button tone="secondary" disabled={!people} onClick={() => proceed({ kind: "create" })}>
        Create a separate event
      </Button>
      <div className={s.cancel}>
        <TextAction onClick={onBack}>Cancel</TextAction>
      </div>
    </MobileLayout>
  );
}
