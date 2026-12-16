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
  note: string | null;
  amount_paise: number | null;
  gst: Gst | null;
  occurred_at: string;
  actor: { display_name: string };
};

const id = string().uuid().required();
const schema = object({
  event_id: id,
  revision: number().integer().positive().max(2147483647).required(),
  request_id: id,
  quote_id: id.nullable(),
  decision: mixed<"declined" | "no_response">().oneOf(["declined", "no_response"]).required(),
  reason: mixed<Reason>().oneOf(LOSS_REASONS).nullable().defined(),
  note: string()
    .max(LOSS_NOTE_LIMIT)
    .matches(/^[^\u0000]*$/)
    .nullable(),
})
  .noUnknown()
  .required();

export function parseLoss(input: unknown) {
  try {
    const value = schema.validateSync(input, { strict: true });
    const note = value.note?.trim() || null;
    if ((value.decision === "declined") !== (value.reason !== null)) throw new CrmInputError("reason");
    if (value.reason === "Other" && !note) throw new CrmInputError("note");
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
