import { array, boolean, InferType, mixed, number, object, string } from "yup";
import { CrmInputError, normalizePhone } from "./contracts";

const id = string().uuid().required();
const target = { event_id: id, revision: number().integer().positive().max(2147483647).required() };
const role = string().nullable().defined();
const fields = {
  full_name: string().matches(/\S/).required(),
  phone: string().required(),
  relationship: role,
  responsibilities: role,
};
const candidate = object({ id, name: string().required() }).noUnknown().required();
const choice = object({
  reviewed: array().of(candidate).min(1).required(),
  person_id: id.nullable().defined(),
})
  .noUnknown()
  .default(undefined);
const add = object({
  ...target,
  ...fields,
  operation: mixed<"add">().oneOf(["add"]).required(),
  choice,
})
  .noUnknown()
  .required();
const edit = object({
  ...target,
  ...fields,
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
  if (add.isValidSync(input, strict) || edit.isValidSync(input, strict)) {
    return {
      ...input,
      full_name: input.full_name.trim(),
      phone: normalizePhone(input.phone),
      relationship: input.relationship?.trim() || null,
      responsibilities: input.responsibilities?.trim() || null,
    };
  }
  throw new CrmInputError("contact");
}
