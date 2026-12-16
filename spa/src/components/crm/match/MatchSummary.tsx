import { formatRupees, pricingAnswers, type PricingDraft } from "../../../utils/lib/crm/pricing";
import { orderFunctions } from "../../../utils/lib/crm/functions";
import React from "react";
import {
  canUpdate,
  type MatchedEvent,
  type MatchedPerson,
  type Matches,
  type PersonChoice,
} from "../../../utils/lib/crm/matching";
import s from "./match.module.css";

const stages = {
  new_inquiry: "New inquiry",
  quote_sent: "Quote sent",
  lost: "Lost",
  converted: "Converted",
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

// Use the same short reference everywhere in this review, even when IDs share a prefix.
function reference(id: string, rows: { id: string }[]) {
  let length = 6;
  while (length < id.length && rows.some((row) => row.id !== id && row.id.startsWith(id.slice(0, length)))) {
    length++;
  }
  return id.slice(0, length);
}

export function personLabel(person: MatchedPerson, people: MatchedPerson[]) {
  const name = person.name.trim().toLowerCase();
  return people.some((p) => p.id !== person.id && p.name.trim().toLowerCase() === name)
    ? person.name + " · " + reference(person.id, people)
    : person.name;
}

export function SavedNames({ matches, choices }: { matches: Matches; choices: PersonChoice[] }) {
  const selected = matches.people.filter((p) =>
    choices.some((choice) => choice.kind === "existing" && choice.personId === p.id),
  );
  if (!selected.length) return null;
  return (
    <p className={s.hint}>
      We’ll use {selected.map((p) => personLabel(p, matches.people)).join(", ")}. Saved contacts won’t be
      renamed.
    </p>
  );
}

export function EventDetails({ event, matches }: { event: MatchedEvent; matches: Matches }) {
  const functions = orderFunctions(event.functions.map((fn) => ({ ...fn, event_date: fn.date })));
  return (
    <span className={s.details}>
      <span className={s.muted}>Existing event · Ref {reference(event.id, matches.events)}</span>
      <strong>
        {stages[event.stage]}
        {!canUpdate(event) && " · Closed"}
      </strong>
      <span>Primary contact · {event.primary}</span>
      <span>Owner · {event.owner}</span>
      {functions.map((fn, i) => (
        <span key={i}>
          {fn.name} · {date(fn.date)} · {fn.venues.join(", ") || "Venue unknown"}
        </span>
      ))}
      <span className={s.muted}>
        Matched{" "}
        {event.people
          .map((link) => {
            const person = matches.people.find((p) => p.id === link.id)!;
            const name = personLabel(person, matches.people);
            return link.relationship ? name + " (" + link.relationship + ")" : name;
          })
          .join(", ")}
      </span>
    </span>
  );
}

export function IncomingFunctions({
  functions,
}: {
  functions: { name: string; event_date?: string | null }[];
}) {
  return (
    <div className={s.summary}>
      <span className={s.muted}>Incoming functions</span>
      {orderFunctions(functions).map((fn, i) => (
        <span key={i}>
          {fn.name} · {date(fn.event_date)}
        </span>
      ))}
    </div>
  );
}

export function UpdateEffects({ pricing }: { pricing: PricingDraft }) {
  const { budget_paise, estimate_paise, next_promise } = pricingAnswers(pricing);
  return (
    <div className={s.effects}>
      <p>
        Updating adds functions, new contacts and follow-ups. The owner, primary contact, existing roles and
        original notes stay the same. Incoming roles and notes go into history.
      </p>
      {pricing.quotes && <p>New options are added as alternatives if an offer is already saved.</p>}
      {(budget_paise !== null || estimate_paise !== null || next_promise) && (
        <strong>
          Budget{budget_paise !== null && " (" + formatRupees(budget_paise) + ")"}, estimate
          {estimate_paise !== null && " (" + formatRupees(estimate_paise) + ")"} and next step only fill empty
          fields. Saved amounts, including ₹0, stay the same.
        </strong>
      )}
    </div>
  );
}
