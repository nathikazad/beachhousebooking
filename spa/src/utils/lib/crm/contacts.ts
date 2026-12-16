import { array, boolean, InferType, mixed, number, object, string } from "yup";
import { contactFields, CrmInputError, normalizePhone } from "./contracts";

const id = string().uuid().required();
const target = { event_id: id, revision: number().integer().positive().max(2147483647).required() };
const candidate = object({ id, name: string().required() }).noUnknown().required();
const choice = object({
  reviewed: array().of(candidate).min(1).required(),
  person_id: id.nullable().defined(),
})
  .noUnknown()
  .default(undefined)
  .optional();
const add = object({
  ...target,
  ...contactFields,
  operation: mixed<"add">().oneOf(["add"]).required(),
  choice,
})
  .noUnknown()
  .required();
const edit = object({
  ...target,
  ...contactFields,
  operation: mixed<"edit">().oneOf(["edit"]).required(),
  contact_id: id,
  make_primary: boolean().required(),
})
  .noUnknown()
  .required();
const move = object({ work_id: id, recipient_id: id }).noUnknown().required();
const unlink = object({
  ...target,
  operation: mixed<"unlink">().oneOf(["unlink"]).required(),
  contact_id: id,
  moves: array().of(move).required(),
})
  .noUnknown()
  .required();

export type ContactChange = InferType<typeof add | typeof edit | typeof unlink>;
export type Candidate = InferType<typeof candidate>;
export type Move = InferType<typeof move>;
export type ContactResult = { revision: number } | { matches: Candidate[] };

export function parseContactChange(input: unknown): ContactChange {
  const strict = { strict: true };
  if (unlink.isValidSync(input, strict)) return input;
  const schema = add.isValidSync(input, strict) ? add : edit.isValidSync(input, strict) ? edit : null;
  if (!schema) throw new CrmInputError("contact");
  const normalized = schema.cast(input);
  return { ...normalized, phone: normalizePhone(normalized.phone) };
}

const matches = object({ matches: array().of(candidate).required() })
  .noUnknown()
  .required();

export function contactResult(value: unknown, revision: number): ContactResult {
  if (matches.isValidSync(value, { strict: true })) return value;
  if (value && typeof value === "object" && "revision" in value && value.revision === revision + 1)
    return { revision: value.revision };
  throw new Error("Invalid contact result");
}
