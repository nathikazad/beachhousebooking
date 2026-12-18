import type { PricingDraft } from "../../../utils/lib/crm/pricing";
import type { DateFields } from "../../../utils/lib/crm/functionDate";
import React, { useEffect, useId, useRef, useState } from "react";
import {
  canUpdate,
  matchContacts,
  protectedQuote,
  resolvePeople,
  type MatchContact,
  type MatchDecision,
  type MatchedEvent,
  type Matches,
  type PersonChoice,
} from "../../../utils/lib/crm/matching";
import { Button, Header, MobileLayout, PersonRow, TextAction } from "../ui";
import { EventDetails, IncomingFunctions, personLabel, SavedNames, UpdateEffects } from "./MatchSummary";
import s from "./match.module.css";

type Props = {
  contacts: MatchContact[];
  matches: Matches;
  functions: (DateFields & { name: string })[];
  pricing: PricingDraft;
  hasInquiryDetails: boolean;
  onBack: () => void;
  onCorrect: (key: string) => void;
  onContinue: (choice: MatchDecision) => void;
};

function PersonChoices({
  contact,
  matches,
  choices,
  onChoose,
  onCorrect,
}: {
  contact: MatchContact;
  matches: Matches;
  choices: PersonChoice[];
  onChoose: (choice: PersonChoice) => void;
  onCorrect: () => void;
}) {
  const group = useId();
  const candidates = matches.people.filter((p) => p.phone === contact.phone);
  if (!candidates.length) return null;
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
              Use {personLabel(person, matches.people)}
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

// A changed lookup must never inherit a selection from an earlier review.
export function MatchReview(props: Props) {
  return <Review key={props.matches.snapshot} {...props} />;
}

function Review({
  contacts,
  matches,
  functions,
  pricing,
  hasInquiryDetails,
  onBack,
  onCorrect,
  onContinue,
}: Props) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);
  const [choices, setChoices] = useState<PersonChoice[]>([]);
  const [target, setTarget] = useState<MatchedEvent>();
  const [keepQuote, setKeepQuote] = useState(false);
  const protection = protectedQuote(target, pricing.quote);
  const group = useId();
  const hasOpenEvent = matches.events.some(canUpdate);
  const normalized = matchContacts(contacts);
  const people = resolvePeople(normalized, matches, choices);
  function proceed(event: MatchDecision["event"]) {
    if (people) onContinue({ snapshot: matches.snapshot, people, event });
  }
  return (
    <MobileLayout header={<Header title="Number already saved" titleRef={title} onBack={onBack} />}>
      <h2 className={s.title}>Is this the same event?</h2>
      <p className={s.hint}>
        {hasOpenEvent
          ? "Confirm who’s using each saved number. Then choose an open event or start a separate one."
          : "Confirm who’s using each saved number to start a separate event."}
      </p>
      {normalized.map((contact) => (
        <PersonChoices
          key={contact.key}
          contact={contact}
          matches={matches}
          choices={choices}
          onCorrect={() => onCorrect(contact.key)}
          onChoose={(choice) => setChoices((prev) => [...prev.filter((c) => c.key !== choice.key), choice])}
        />
      ))}
      <SavedNames matches={matches} choices={choices} />
      {matches.events.length > 0 && (
        <fieldset className={s.group}>
          <legend className={s.legend}>{hasOpenEvent ? "Which event?" : "Closed events"}</legend>
          {matches.events.map((event) => (
            <label key={event.id} className={s.choice}>
              <input
                type="radio"
                name={group}
                disabled={!canUpdate(event)}
                checked={target?.id === event.id}
                onChange={() => {
                  setTarget(event);
                  setKeepQuote(false);
                }}
              />
              <EventDetails event={event} matches={matches} />
            </label>
          ))}
        </fieldset>
      )}
      <IncomingFunctions functions={functions} />
      {hasOpenEvent && (
        <>
          <UpdateEffects event={target} pricing={pricing} hasInquiryDetails={hasInquiryDetails} />
          {protection && (
            <label className={s.choice}>
              <input type="checkbox" checked={keepQuote} onChange={(e) => setKeepQuote(e.target.checked)} />
              <span>
                {protection === "unresolved"
                  ? "Leave out the new quote. I’ll review the quote history on the event."
                  : "Keep the saved quote and leave out the new one."}
              </span>
            </label>
          )}
          <Button
            disabled={!people || !target || (!!protection && !keepQuote)}
            onClick={() =>
              target &&
              proceed({
                kind: "update",
                eventId: target.id,
                revision: target.revision,
                ...(protection && { keep_quote: true }),
              })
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
