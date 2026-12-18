import { mixed, number, object, string, ValidationError, type InferType } from "yup";
import { CrmInputError, missingDetails } from "./contracts";

const id = string().uuid().lowercase().required();
const signature = string()
  .required()
  .matches(/^[a-f0-9]{64}$/);
const base = {
  event_id: id,
  revision: number().integer().positive().max(2147483647).required(),
};
const target = { ...base, function_id: id };
const consent = { proof: signature, request_id: id };
const action = <T extends string>(name: T) => mixed<T>().oneOf([name]).required();
const commands = {
  list: object({ ...base, action: action("list") }),
  review_hold: object({
    ...target,
    action: action("review_hold"),
    fill: missingDetails,
  }),
  review_release: object({ ...target, action: action("review_release") }),
  hold: object({
    ...target,
    action: action("hold"),
    fill: missingDetails,
    ...consent,
  }),
  release_hold: object({
    ...target,
    action: action("release_hold"),
    ...consent,
  }),
};

function parseCommand(input: unknown) {
  if (!input || typeof input !== "object" || !("action" in input)) throw new CrmInputError("action");
  const { action } = input;
  if (
    action !== "list" &&
    action !== "review_hold" &&
    action !== "review_release" &&
    action !== "hold" &&
    action !== "release_hold"
  )
    throw new CrmInputError("action");
  try {
    const schema = commands[action].noUnknown().required();
    const valid = schema.validateSync(input, { strict: true });
    return schema.cast(valid);
  } catch (error) {
    if (error instanceof ValidationError) throw new CrmInputError(error.path || "input");
    throw error;
  }
}

// Keep the historic command shape for receipt replay. A new hold form
// can submit only a guest count.
export type MissingDetails = InferType<typeof missingDetails>;
export type HoldFill = Pick<MissingDetails, "guest_count">;
export type ReservationCommand = ReturnType<typeof parseCommand>;
export type Decision = Extract<ReservationCommand, { request_id: string }>;
export type Reconcile = { action: "reconcile"; decision: Decision };
export type Command = ReservationCommand | Reconcile;

// Reconciliation can close the exact attempt whose response was lost.
// It cannot execute the decision, change an event or reserve inventory.
export function parseReservationCommand(input: unknown): Command {
  if (input && typeof input === "object" && "action" in input && input.action === "reconcile") {
    if (!("decision" in input) || Object.keys(input).length !== 2) throw new CrmInputError("decision");
    const decision = parseCommand(input.decision);
    if (!("request_id" in decision)) throw new CrmInputError("decision");
    return { action: "reconcile", decision };
  }
  return parseCommand(input);
}

export type HoldAction = "hold" | "release_hold";
export type ReviewPeriod = {
  start: string;
  end: string;
  venues: string[];
  functions: {
    id: string;
    name: string;
    guests: number | null;
    bookingGuests?: number;
  }[];
};
export type HoldReview = {
  action: "hold" | "release_hold";
  proof: string;
  customer: string;
  periods: ReviewPeriod[];
};
export type Saved = { revision: number; replayed: boolean };
export type Uncommitted = { committed: false };
