import { personLabel, reference } from "../../../utils/lib/crm/labels";
export { personLabel } from "../../../utils/lib/crm/labels";
import React from "react";
import {
  canUpdate,
  type MatchedEvent,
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
  return (
    <span className={s.details}>
      <span className={s.muted}>Existing event · Ref {reference(event.id, matches.events)}</span>
      <strong>
        {stages[event.stage]}
        {!canUpdate(event) && " · Closed"}
      </strong>
      <span>Primary contact · {event.primary}</span>
      <span>Owner · {event.owner}</span>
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
      {functions.map((fn, i) => (
        <span key={i}>
          {fn.name} · {date(fn.event_date)}
        </span>
      ))}
    </div>
  );
}

export function UpdateEffects({ budget }: { budget: string }) {
  return (
    <div className={s.effects}>
      <p>
        Updating adds functions, new contacts and follow-ups. The owner, primary contact, existing roles,
        budget and original notes stay the same. Incoming roles and notes go into history.
      </p>
      {budget.trim() && (
        <strong>The budget you entered (₹{budget.trim()}) will not be saved on update.</strong>
      )}
    </div>
  );
}
