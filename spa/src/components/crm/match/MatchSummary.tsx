import { needsStageReview } from "../../../utils/lib/crm/contracts";
import { personLabel, reference } from "../../../utils/lib/crm/labels";
export { personLabel } from "../../../utils/lib/crm/labels";
import { formatRupees, pricingAnswers, type PricingDraft } from "../../../utils/lib/crm/pricing";
import { functionDateLabel, type DateFields } from "../../../utils/lib/crm/functionDate";
import { orderFunctions } from "../../../utils/lib/crm/functions";
import React from "react";
import {
  canUpdate,
  protectedQuote,
  type MatchedEvent,
  type Matches,
  type PersonChoice,
} from "../../../utils/lib/crm/matching";
import s from "./match.module.css";

const stages = {
  new_inquiry: "New inquiry",
  quote_sent: "Quote sent",
  lost: "Lost",
  pre_confirmed: "Pre-confirmed",
  confirmed: "Confirmed",
};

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
  const functions = orderFunctions(event.functions.map((fn) => ({ ...fn, event_date: fn.date, event_month: fn.month })));
  return (
    <span className={s.details}>
      <span className={s.muted}>Existing event · Ref {reference(event.id, matches.events)}</span>
      <strong>
        {needsStageReview(event) ? "Review stage" : stages[event.stage]}
        {event.booking_review && " · Check Booking"}
        {!canUpdate(event) && " · Closed"}
      </strong>
      <span>Primary contact · {event.primary}</span>
      <span>Owner · {event.owner}</span>
      {event.quote_state === "unresolved" && <span>Quote history needs review</span>}
      {functions.map((fn, i) => (
        <span key={i}>
          {fn.name} · {functionDateLabel(fn)} · {fn.venues.join(", ") || "Venue unknown"}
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
  functions: (DateFields & { name: string })[];
}) {
  return (
    <div className={s.summary}>
      <span className={s.muted}>Incoming functions</span>
      {orderFunctions(functions).map((fn, i) => (
        <span key={i}>
          {fn.name} · {functionDateLabel(fn)}
        </span>
      ))}
    </div>
  );
}

export function UpdateEffects({
  event,
  pricing,
  hasInquiryDetails,
}: {
  event?: MatchedEvent;
  pricing: PricingDraft;
  hasInquiryDetails: boolean;
}) {
  const { budget_paise, quote } = pricingAnswers(pricing);
  const protection = protectedQuote(event, quote);
  return (
    <div className={s.effects}>
      <p>
        Updating adds functions and new contacts. The owner, primary contact, existing roles and
        original notes stay the same. Find new roles for existing contacts and incoming event notes under
        “Inquiry added” in Progress updates.
      </p>
      {hasInquiryDetails && (
        <p>
          The bride’s name you entered will appear in Progress updates. The original inquiry stays unchanged.
        </p>
      )}
      {protection && quote && (
        <strong>
          {protection === "unresolved" ? "No price is confirmed." : "The saved quote stays the same."}
          {" "}The incoming quote of {formatRupees(quote.amount_paise)} and its terms won’t be saved.
          {protection === "unresolved" && " Check the quote history on the event before confirming a price."}
        </strong>
      )}
      {(budget_paise !== null || (quote && !protection)) && (
        <strong>
          Budget{budget_paise !== null && " (" + formatRupees(budget_paise) + ")"}
          {quote && !protection && " and quote (" + formatRupees(quote.amount_paise) + ")"}
          {" "}only fill empty fields. Saved amounts, including ₹0, stay the same.
        </strong>
      )}
    </div>
  );
}
