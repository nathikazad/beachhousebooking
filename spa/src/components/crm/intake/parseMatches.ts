import { isCalendarDay, isCalendarMonth } from "../../../utils/lib/crm/functionDate";
import { array, boolean, mixed, number, object, string } from "yup";
import { STAGES } from "../../../utils/lib/crm/contracts";
import {
  MATCH_QUOTE_STATES,
  type MatchContact,
  type MatchedEvent,
  type Matches,
} from "../../../utils/lib/crm/matching";

const id = string().uuid().lowercase().required();
const label = string().matches(/\S/).required();
const date = string()
  .nullable()
  .defined()
  .test("date", "Invalid date", (value) => value === null || isCalendarDay(value));
const month = string().test("month", "Invalid month", (value) => value === undefined || isCalendarMonth(value));

const person = object({ id, name: label, phone: label }).required();
const link = object({ id, relationship: string().nullable().defined() }).required();
const event = object({
  id,
  revision: number().integer().positive().max(2147483647).required(),
  quote_state: mixed<MatchedEvent["quote_state"]>().oneOf(MATCH_QUOTE_STATES).required(),
  stage: mixed<(typeof STAGES)[number]>().oneOf(STAGES).required(),
  fully_confirmed: boolean().optional(),
  booking_review: boolean().optional(),
  manual_stage_unknown: boolean().optional(),
  primary: label,
  owner: label,
  people: array().of(link).min(1).required(),
  functions: array()
    .of(
      object({ name: label, date, month, venues: array().of(label).required() })
        .required()
        .test("precision", "Conflicting date", (item) => !item.date || !item.month),
    )
    .min(1)
    .required(),
}).required();
const lookup = object({
  snapshot: string().matches(/^[a-f0-9]{64}$/).required(),
  people: array().of(person).required(),
  events: array().of(event).required(),
}).required();

function uniqueIds(rows: { id: string }[]) {
  return new Set(rows.map((row) => row.id)).size === rows.length;
}

// Only the normalized numbers we requested can supply people for this review.
export function parseMatches(input: unknown, contacts: MatchContact[]): Matches {
  const matches = lookup.validateSync(input, { strict: true });
  const phones = new Set(contacts.map((contact) => contact.phone));
  const ids = new Set(matches.people.map((p) => p.id));
  if (
    ids.size !== matches.people.length ||
    matches.people.some((p) => !phones.has(p.phone)) ||
    !uniqueIds(matches.events) ||
    matches.events.some((e) => !uniqueIds(e.people) || e.people.some((p) => !ids.has(p.id)))
  ) {
    throw Error("Inconsistent match response");
  }
  return matches;
}
