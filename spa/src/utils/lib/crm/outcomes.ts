import { mixed, number, object, string, ValidationError } from "yup";
import { CrmInputError } from "./contracts";
import type { Gst } from "./quotes";

export const LOSS_REASONS = [
  "Price too high",
  "Date unavailable",
  "Chose another venue",
  "Event cancelled",
  "Other",
] as const;
export type Reason = (typeof LOSS_REASONS)[number];
export const LOSS_TITLES = {
  quote_declined: "Quote declined",
  inquiry_declined: "Inquiry declined",
  no_response: "No response",
};
export const LOSS_KINDS = Object.keys(LOSS_TITLES);
export const LOSS_NOTE_LIMIT = 2000;

export type SentPrice = { id: string; amount_paise: number; gst: Gst | null };
export type LossSummary = { kind: keyof typeof LOSS_TITLES; reason: Reason | null };
export type Loss = LossSummary & {
  id: string;
  previous_stage: "new_inquiry" | "quote_sent";
  owner_staff_id: string;
  note: string | null;
  amount_paise: number | null;
  gst: Gst | null;
  occurred_at: string;
  actor: { display_name: string };
};

type Decision = "declined" | "no_response";
const id = string().uuid().required();
const schema = object({
  event_id: id,
  revision: number().integer().positive().max(2147483647).required(),
  request_id: id,
  quote_id: id.nullable(),
  decision: mixed<Decision>().oneOf(["declined", "no_response"]).required(),
  reason: mixed<Reason>().oneOf(LOSS_REASONS).nullable().defined(),
  note: string()
    .max(LOSS_NOTE_LIMIT)
    .matches(/^[^\u0000]*$/)
    .nullable(),
})
  .noUnknown()
  .required();

export function lossRequirements(decision: Decision, reason: Reason | null, rawNote?: string | null) {
  const note = rawNote?.trim() || null;
  const noteRequired = reason === "Other";
  const invalidReason = (decision === "declined") !== (reason !== null);
  const error = invalidReason ? "reason" : noteRequired && !note ? "note" : null;
  return { note, noteRequired, error };
}

export function parseLoss(input: unknown) {
  try {
    const value = schema.validateSync(input, { strict: true });
    const { note, error } = lossRequirements(value.decision, value.reason, value.note);
    if (error) throw new CrmInputError(error);
    return {
      ...value,
      request_id: value.request_id.toLowerCase(),
      quote_id: value.quote_id?.toLowerCase() ?? null,
      note,
    };
  } catch (error) {
    if (error instanceof ValidationError) throw new CrmInputError(error.path || "input");
    throw error;
  }
}

export type LossCommand = ReturnType<typeof parseLoss>;
