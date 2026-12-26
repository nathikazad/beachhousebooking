import { array, boolean, lazy, mixed, number, object, string } from "yup";
import { CrmInputError, normalizePhone } from "./contracts";
import { STAGES, workOpen } from "./stages";

export type MatchContact = { key: string; full_name: string; phone: string };
export type MatchedPerson = { id: string; name: string; phone: string };
export type MatchedEvent = {
  id: string;
  revision: number;
  stage: (typeof STAGES)[number];
  fully_confirmed?: boolean;
  manual_stage_unknown?: boolean;
  booking_review?: boolean;
  primary: string;
  owner: string;
  people: { id: string; relationship: string | null }[];
  functions: { name: string; date: string | null; month?: string; venues: string[] }[];
};
export type Matches = {
  snapshot: string;
  people: MatchedPerson[];
  events: MatchedEvent[];
};

export type PersonChoice = { key: string } & ({ kind: "new" } | { kind: "existing"; personId: string });
export type MatchDecision = {
  snapshot: string;
  people: PersonChoice[];
  event: { kind: "create" } | { kind: "update"; eventId: string; revision: number };
};

const contactList = array()
  .of(
    object({
      key: string().trim().required(),
      full_name: string().matches(/\S/).required(),
      phone: string().required(),
    }).required(),
  )
  .min(1)
  .required();

// Project the same fields from the lookup and the final raw intake contacts.
// In particular a caller cannot bypass matching by supplying a person ID.
export function matchContacts(input: unknown): MatchContact[] {
  if (!contactList.isValidSync(input, { strict: true })) throw new CrmInputError("contacts");
  const keys = new Set<string>();
  return input.map(({ key, full_name, phone }) => {
    if (keys.has(key)) throw new CrmInputError("contacts");
    keys.add(key);
    return { key, full_name: full_name.trim(), phone: normalizePhone(phone) };
  });
}

const id = string().uuid().required();
const key = string().trim().required();
const decision = object({
  snapshot: string()
    .matches(/^[a-f0-9]{64}$/)
    .required(),
  people: array()
    .of(
      lazy((value) =>
        value?.kind === "existing"
          ? object({ key, kind: mixed<"existing">().oneOf(["existing"]).required(), personId: id })
              .noUnknown()
              .required()
          : object({ key, kind: mixed<"new">().oneOf(["new"]).required() })
              .noUnknown()
              .required(),
      ),
    )
    .min(1)
    .required(),
  event: lazy((value) =>
    value?.kind === "update"
      ? object({
          kind: mixed<"update">().oneOf(["update"]).required(),
          eventId: id,
          keep_quote: boolean().optional(),
          revision: number().integer().positive().max(2147483647).required(),
        })
          .noUnknown()
          .required()
      : object({ kind: mixed<"create">().oneOf(["create"]).required() })
          .noUnknown()
          .required(),
  ),
})
  .noUnknown()
  .required();

// Only the server compares the retired keep_quote flag on committed receipts.
export function parseMatch(input: unknown) {
  if (input === undefined) return;
  if (!decision.isValidSync(input, { strict: true })) throw new CrmInputError("match");
  return input;
}

export function canUpdate(event: MatchedEvent) {
  return workOpen(event);
}

// Each supplied contact has its own key, even relatives sharing one phone.
// Only unmatched numbers can proceed without an explicit person choice.
export function resolvePeople(
  contacts: MatchContact[],
  matches: Matches,
  choices: PersonChoice[],
  mode: "review" | "submitted" = "review",
) {
  const byKey = new Map(choices.map((choice) => [choice.key, choice]));
  if (byKey.size !== choices.length || (mode === "submitted" && byKey.size !== contacts.length)) return null;
  const people: PersonChoice[] = [];
  const selected = new Set<string>();
  for (const contact of contacts) {
    const candidates = matches.people.filter((person) => person.phone === contact.phone);
    const choice = byKey.get(contact.key);
    if (!choice && (mode === "submitted" || candidates.length)) return null;
    if (choice?.kind === "existing") {
      if (selected.has(choice.personId) || !candidates.some((person) => person.id === choice.personId))
        return null;
      selected.add(choice.personId);
    }
    people.push(choice ?? { key: contact.key, kind: "new" });
  }
  return people;
}
