import { currentOption, quotesSchema } from "./quotes";
import { optionalChoices, venueChoices } from "./functionChoices";
import { parsePhoneNumberFromString } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/metadata.max.json";
import moment from "moment-timezone";
import {
  AnySchema,
  array,
  boolean,
  InferType,
  lazy,
  mixed,
  number,
  object,
  string,
  ValidationError,
} from "yup";

export const CHANNELS = ["call", "whatsapp", "walk_in", "other"] as const;
export const ACTIONS = ["call", "send_quote", "visit", "other"] as const;
export const OPEN_STAGES = ["new_inquiry", "quote_sent"] as const;
export const STAGES = [...OPEN_STAGES, "lost", "converted"] as const;
export const isOpenStage = (stage: string) => OPEN_STAGES.some((value) => value === stage);

export class CrmInputError extends Error {
  readonly code = "invalid_input";

  constructor(readonly path: string) {
    super("invalid_input");
    this.name = "CrmInputError";
  }
}

function validate<S extends AnySchema>(schema: S, input: unknown): InferType<S> {
  try {
    // Validate first so Yup cannot coerce wrong types or strip unknown keys before checking them.
    const valid = schema.validateSync(input, { strict: true });
    return schema.cast(valid);
  } catch (error) {
    if (error instanceof ValidationError) throw new CrmInputError(error.path || "input");
    throw error;
  }
}

export function normalizePhone(raw: string): string {
  return mobileNumber(raw, "phone");
}

function mobileNumber(raw: string, path: string): string {
  if (typeof raw !== "string") throw new CrmInputError(path);
  const digits = raw.replace(/[\s().-]/g, "").replace(/^00/, "+");
  const international = /^91[6-9]\d{9}$/.test(digits) ? "+" + digits : digits;
  const phone = /^\+?\d+$/.test(international)
    ? parsePhoneNumberFromString(international, { defaultCountry: "IN", extract: false }, metadata)
    : undefined;
  const type = phone?.getType();
  if (
    !phone?.isValid() ||
    (type !== "MOBILE" && type !== "FIXED_LINE_OR_MOBILE") ||
    phone.number.length < 9 ||
    (phone.country === "IN" && !/^\+91[6-9]\d{9}$/.test(phone.number))
  ) {
    throw new CrmInputError(path);
  }
  return phone.number;
}

const id = string().uuid().required();
const key = string().trim().required();
const text = string().transform((value) => value?.trim() || null);
const label = text.matches(/\S/).required();
const optional = text.nullable();
const isDate = (value: string) =>
  !value.startsWith("0000-") && moment.utc(value, "YYYY-MM-DD", true).isValid();
const date = optional.test("date", "Invalid date", (value) => !value?.trim() || isDate(value));
const time = optional
  .matches(/^(?:([01]\d|2[0-3]):[0-5]\d(:00)?|\s*)$/)
  .transform((value) => value?.slice(0, 5) ?? null);
const guests = number().integer().min(0).max(2147483647).nullable();
// The hold sheet can fill unanswered questions only. Use the same bounds
// and ordering as the function editor, without accepting empty answers.
export const missingDetails = object({
  event_date: date.required().matches(/\S/).optional(),
  start_time: time.required().matches(/\S/).optional(),
  end_time: time.required().matches(/\S/).optional(),
  guest_count: guests.nonNullable().optional(),
  venues: venueChoices.min(1).optional(),
}).noUnknown().required();
const stay = object({
  property: optional,
  guest_count: guests,
  arrival_date: date,
  arrival_time: time,
  departure_date: date.test("order", "Check departure date", (end, { parent }) => {
    const start = parent.arrival_date;
    return !end?.trim() || typeof start !== "string" || !start.trim() || end >= start;
  }),
  departure_time: time.test("order", "Check departure time", (end, { parent }) => {
    const { arrival_date, departure_date, arrival_time } = parent;
    if (typeof arrival_date !== "string" || !arrival_date.trim() || arrival_date !== departure_date)
      return true;
    return (
      !end?.trim() ||
      typeof arrival_time !== "string" ||
      !arrival_time.trim() ||
      end.slice(0, 5) > arrival_time.slice(0, 5)
    );
  }),
  notes: optional,
})
  .noUnknown()
  .required()
  .test("has-details", "Empty stay", (value) =>
    Object.values(value).some((v) => (typeof v === "string" ? v.trim() : v != null)),
  );

export type StayInput = InferType<typeof stay>;
export function parseStay(input: unknown): StayInput {
  return validate(stay, input);
}

const role = {
  key,
  is_primary: boolean().required(),
  relationship: optional,
};
const newPerson = object({
  ...role,
  full_name: label,
  phone: string().required(),
})
  .noUnknown()
  .required();
const existing = object({ ...role, existing_person_id: id })
  .noUnknown()
  .required();
const contact = lazy((value) =>
  value && typeof value === "object" && "existing_person_id" in value ? existing : newPerson,
);
const reminder = {
  assignee_staff_id: id,
  action: mixed<(typeof ACTIONS)[number]>().oneOf(ACTIONS).required(),
  due_at: string()
    .required()
    .test(
      "instant",
      "Reminder needs an explicit offset",
      (value) =>
        /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,6})?)?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/.test(value) &&
        moment.parseZone(value, moment.ISO_8601, true).isValid(),
    ),
  note: optional,
};
export const replacementSchema = object({
  ...reminder,
  recipient_contact_id: id,
})
  .noUnknown()
  .required();
export type Replacement = InferType<typeof replacementSchema>;

// Count raw UTF-16 code units (String.length) before trimming. SQL also caps characters.
export const PROGRESS_LIMIT = 2000;
export const progressExcess = (value: string) => Math.max(0, value.length - PROGRESS_LIMIT);
const visibleText = new RegExp("[^\\s\\p{C}\\p{M}\\u2800]", "u");
export const hasProgressText = (value: string) => visibleText.test(value);
const progress = text.max(PROGRESS_LIMIT).matches(/^[^\u0000]*$/);
const progressSchema = object({
  event_id: id,
  request_id: id,
  body: progress.required().test("visible", "Write an update", hasProgressText),
})
  .noUnknown()
  .required();

const paise = number().integer().min(0).max(Number.MAX_SAFE_INTEGER).nullable();
const pricing = {
  quotes: quotesSchema,
  budget_paise: paise,
  estimate_paise: paise,
  next_promise: optional,
  notes: optional,
};

const pricingEdit = object({
  estimate_option_id: id.lowercase().optional(),
  quotes: quotesSchema,
  eventId: id,
  revision: number().integer().positive().max(2147483647).required(),
  budget_paise: pricing.budget_paise.defined(),
  estimate_paise: pricing.estimate_paise,
  next_promise: pricing.next_promise.defined(),
})
  .noUnknown()
  .required();

export type ProgressCommand = InferType<typeof progressSchema>;
export function parseProgress(input: unknown): ProgressCommand {
  return validate(progressSchema, input);
}

// A package determines its own estimate on both intake and saved edits.
function checkedEstimate({ quotes, estimate_paise }: Pick<CreateEvent, "quotes" | "estimate_paise">) {
  if (!quotes) {
    if (estimate_paise === undefined) throw new CrmInputError("estimate_paise");
    return estimate_paise;
  }
  const amount = currentOption(quotes).amount_paise;
  if (estimate_paise != null && estimate_paise !== amount) throw new CrmInputError("estimate_paise");
  return amount;
}

export function parsePricingEdit(input: unknown) {
  const edit = validate(pricingEdit, input);
  if (
    edit.estimate_option_id &&
    !edit.quotes?.options.some((item) => item.option_id === edit.estimate_option_id)
  )
    throw new CrmInputError("estimate_option_id");
  return { ...edit, estimate_paise: checkedEstimate(edit) };
}

const functionFields = {
  name: label,
  event_date: date,
  start_time: time,
  end_time: time,
  guest_count: guests,
  notes: optional,
};
const functionSchema = object({ ...functionFields, choices: optionalChoices, stays: array(stay).optional() }).noUnknown().required();

export type FunctionInput = InferType<typeof functionSchema>;

export function parseFunction(input: unknown): FunctionInput {
  return validate(functionSchema, input);
}

const editTarget = {
  eventId: id,
  revision: number().integer().positive().max(2147483647).required(),
};

const functionChanges = {
  add: object({ ...editTarget, action: mixed<"add">().oneOf(["add"]).required(), value: functionSchema })
    .noUnknown()
    .required(),
  edit: object({
    ...editTarget,
    action: mixed<"edit">().oneOf(["edit"]).required(),
    functionId: id,
    value: functionSchema,
  })
    .noUnknown()
    .required(),
  delete: object({ ...editTarget, action: mixed<"delete">().oneOf(["delete"]).required(), functionId: id })
    .noUnknown()
    .required(),
  restore: object({ ...editTarget, action: mixed<"restore">().oneOf(["restore"]).required(), functionId: id })
    .noUnknown()
    .required(),
};

export type FunctionChange = InferType<(typeof functionChanges)[keyof typeof functionChanges]>;

export function parseFunctionChange(input: unknown): FunctionChange {
  if (!input || typeof input !== "object" || !("action" in input)) throw new CrmInputError("action");
  const { action } = input;
  if (action !== "add" && action !== "edit" && action !== "delete" && action !== "restore") {
    throw new CrmInputError("action");
  }
  const command = validate(functionChanges[action], input);
  // An omitted field in a replacement must not silently erase a saved answer.
  if (command.action === "edit") {
    for (const key of Object.keys(functionFields)) {
      if (!Object.hasOwn(command.value, key)) throw new CrmInputError("value." + key);
    }
  }
  return command;
}

const receivedOn = string().required().test("date", "Invalid date", isDate);
const channel = mixed<(typeof CHANNELS)[number]>().oneOf(CHANNELS).required();

const pageVersion = number().integer().positive().max(2147483647);
const photoSelection = object({ draft_id: id, front: pageVersion, back: pageVersion })
  .noUnknown()
  .test("page", "Select a page", (v) => !v || !!(v.front || v.back))
  .default(undefined)
  .optional();

const createSchema = object({
  photos: photoSelection,
  request_id: id,
  owner_staff_id: id,
  received_on: receivedOn,
  channel,
  referral_source: optional,
  form_number: optional,
  bride_name: optional,
  ...pricing,
  progress_note: progress.nullable().transform((value) => (value && hasProgressText(value) ? value : null)),
  contacts: array().of(contact).min(1).required(),
  functions: array().of(functionSchema).min(1).required(),
  // Only old receipt hashes include the structured reminder array.
  follow_ups: array()
    .of(
      object({ ...reminder, recipient_key: key })
        .noUnknown()
        .required(),
    )
    .optional(),
})
  .noUnknown()
  .required();

type Contact =
  | (InferType<typeof newPerson> & { existing_person_id?: never })
  | (InferType<typeof existing> & { full_name?: never; phone?: never });
export type CreateEvent = Omit<InferType<typeof createSchema>, "contacts"> & {
  contacts: Contact[];
};
export type SaveResult = { event_id: string; replayed: boolean };

export function parseEvent(input: unknown): CreateEvent {
  let event = validate(createSchema, input);
  if (event.quotes) event = { ...event, estimate_paise: checkedEstimate(event) };
  const keys = new Set<string>();
  const people = new Set<string>();
  const contacts = event.contacts.map((contact, index): Contact => {
    const path = `contacts[${index}]`;
    if (keys.has(contact.key)) throw new CrmInputError(`${path}.key`);
    keys.add(contact.key);
    if ("existing_person_id" in contact) {
      const person = contact.existing_person_id.toLowerCase();
      if (people.has(person)) throw new CrmInputError(`${path}.existing_person_id`);
      people.add(person);
      return contact;
    }
    return { ...contact, phone: mobileNumber(contact.phone, `${path}.phone`) };
  });
  if (contacts.filter((contact) => contact.is_primary).length !== 1) throw new CrmInputError("contacts");
  event.follow_ups?.forEach((item, index) => {
    if (!keys.has(item.recipient_key)) throw new CrmInputError(`follow_ups[${index}].recipient_key`);
  });
  return { ...event, contacts };
}

const notesSchema = object({
  ...editTarget,
  notes: label.nullable(),
}).required();

export function parseNotes(eventId: unknown, revision: unknown, notes: unknown) {
  return validate(notesSchema, { eventId, revision, notes });
}

const completionSchema = object({
  eventId: id,
  workId: id,
  next: replacementSchema.nullable(),
}).required();

export function parseCompletion(eventId: unknown, workId: unknown, next?: unknown) {
  return validate(completionSchema, { eventId, workId, next: next ?? null });
}

// Edits replace one complete section. Missing keys cannot silently erase data.
export const contactFields = {
  full_name: label,
  phone: string().required(),
  relationship: optional.defined(),
};
const contactEdit = object({
  ...editTarget,
  section: mixed<"contact">().oneOf(["contact"]).required(),
  child_id: id,
  ...contactFields,
})
  .noUnknown()
  .required();
const inquiryEdit = object({
  ...editTarget,
  section: mixed<"inquiry">().oneOf(["inquiry"]).required(),
  received_on: receivedOn,
  channel,
  referral_source: optional.defined(),
  form_number: optional.defined(),
  bride_name: optional.defined(),
})
  .noUnknown()
  .required();
const functionEdit = object({
  ...editTarget,
  section: mixed<"function">().oneOf(["function"]).required(),
  child_id: id,
  name: functionFields.name,
  event_date: functionFields.event_date.defined(),
  start_time: functionFields.start_time.defined(),
  end_time: functionFields.end_time.defined(),
  guest_count: functionFields.guest_count.defined(),
  notes: functionFields.notes.defined(),
})
  .noUnknown()
  .required();

export function parseSectionEdit(input: unknown) {
  if (!input || typeof input !== "object" || !("section" in input)) throw new CrmInputError("section");
  switch (input.section) {
    case "contact": {
      const edit = validate(contactEdit, input);
      return { ...edit, phone: normalizePhone(edit.phone) };
    }
    case "function":
      return validate(functionEdit, input);
    case "inquiry":
      return validate(inquiryEdit, input);
    default:
      throw new CrmInputError("section");
  }
}

export type SectionEdit = ReturnType<typeof parseSectionEdit>;

const change = {
  event_id: id,
  request_id: id,
  revision: number().integer().positive().max(2147483647).required(),
};
const reopen = object({
  ...change,
  loss_id: id,
  owner_staff_id: id,
  item: replacementSchema,
})
  .noUnknown()
  .required();

export function parseReopen(input: unknown) {
  const command = validate(reopen, input);
  return {
    ...command,
    event_id: command.event_id.toLowerCase(),
    request_id: command.request_id.toLowerCase(),
    loss_id: command.loss_id.toLowerCase(),
    owner_staff_id: command.owner_staff_id.toLowerCase(),
    item: {
      ...command.item,
      recipient_contact_id: command.item.recipient_contact_id.toLowerCase(),
      assignee_staff_id: command.item.assignee_staff_id.toLowerCase(),
    },
  };
}
export type ReopenCommand = ReturnType<typeof parseReopen>;

const taskSchema = object({
  task: label.test("visible", "Enter a task", hasProgressText).matches(/^[^\u0000]*$/),
  due_at: reminder.due_at,
}).noUnknown().required();

function taskChange<T extends "add" | "edit">(operation: T) {
  return { ...change, operation: mixed<T>().oneOf([operation]).required(), item: taskSchema };
}
const addReminder = object(taskChange("add")).noUnknown().required();
const editReminder = object({ ...taskChange("edit"), work_id: id }).noUnknown().required();
const lifecycle = object({
  ...change, work_id: id,
  operation: mixed<"complete" | "delete" | "restore">().oneOf(["complete","delete","restore"]).required(),
  item: mixed().nullable().oneOf([null]).defined(),
}).noUnknown().required();

export function parseFollowUpChange(input: unknown) {
  if (!input || typeof input !== "object" || !("operation" in input)) throw new CrmInputError("operation");
  if (input.operation === "add") return validate(addReminder,input);
  if (input.operation === "edit") return validate(editReminder,input);
  return validate(lifecycle,input);
}
export type FollowUpChange = ReturnType<typeof parseFollowUpChange>;

// Canonicalize retired commands solely to recover an existing actor receipt.
export function parseLegacyReceipt(input: unknown) {
  if (!input || typeof input !== "object" || !("operation" in input)) throw new CrmInputError("operation");
  if (input.operation === "add")
    return validate(object({ ...taskChange("add"), item: replacementSchema }).noUnknown().required(),input);
  if (input.operation !== "edit" && input.operation !== "complete") throw new CrmInputError("operation");
  return validate(object({ ...change, operation: string().required(), work_id: id, item: replacementSchema }).noUnknown().required(),input);
}

const ownerChange = object({ ...change, owner_staff_id: id }).noUnknown().required();
export type OwnerChange = InferType<typeof ownerChange>;
export function parseOwnerChange(input: unknown): OwnerChange {
  return validate(ownerChange, input);
}
const previewQuote = object({
  ...editTarget,
  retry_id: id.optional(),
  mode: mixed<"preview">().oneOf(["preview"]).required(),
}).noUnknown().required();
const confirmQuote = object({
  ...editTarget,
  mode: mixed<"confirm">().oneOf(["confirm"]).required(),
  request_id: id,
  fingerprint: string().length(64).matches(/^[a-f0-9]+$/).required(),
}).noUnknown().required();

export function parseQuoteSent(input: unknown) {
  return input && typeof input === "object" && "mode" in input && input.mode === "confirm"
    ? validate(confirmQuote, input)
    : validate(previewQuote, input);
}
export type QuoteSentCommand = ReturnType<typeof parseQuoteSent>;

export type QuoteSentResult =
  | { kind: "missing" }
  | { kind: "preview"; amount: string; terms: { label: string; value: string }[]; fingerprint: string }
  | { kind: "saved"; id: string; replayed: boolean };
