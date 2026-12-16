import { parsePhoneNumberFromString } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/metadata.max.json";
import moment from "moment-timezone";
import { array, boolean, InferType, lazy, mixed, number, object, string } from "yup";

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/[\s().-]/g, "").replace(/^00/, "+");
  const international = /^91[6-9]\d{9}$/.test(digits) ? "+" + digits : digits;
  const phone = /^\+?\d+$/.test(international)
    ? parsePhoneNumberFromString(international, { defaultCountry: "IN", extract: false }, metadata)
    : undefined;
  if (
    !phone?.isValid() ||
    phone.number.length < 9 ||
    (phone.country === "IN" && !/^\+91[6-9]\d{9}$/.test(phone.number))
  ) {
    throw new Error("invalid_phone");
  }
  return phone.number;
}

const id = string().uuid().required();
const label = string().trim().required();
const optional = string().trim().min(1).nullable();
const date = string().test(
  "date",
  "Invalid date",
  (value) => value == null || moment.utc(value, "YYYY-MM-DD", true).isValid(),
);
const time = string()
  .matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable();
const role = {
  key: label,
  is_primary: boolean().required(),
  relationship: optional,
  responsibilities: optional,
};
const newPerson = object({ ...role, full_name: label, phone: string().required() })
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
  action: mixed<"call" | "send_quote" | "visit" | "other">()
    .oneOf(["call", "send_quote", "visit", "other"])
    .required(),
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
export const replacementSchema = object({ ...reminder, recipient_contact_id: id })
  .noUnknown()
  .required();
export type Replacement = InferType<typeof replacementSchema>;

const createSchema = object({
  request_id: id,
  owner_staff_id: id,
  received_on: date.required(),
  channel: mixed<"call" | "whatsapp" | "walk_in" | "other">()
    .oneOf(["call", "whatsapp", "walk_in", "other"])
    .required(),
  referral_source: optional,
  form_number: optional,
  bride_name: optional,
  notes: optional,
  budget_paise: number().integer().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
  contacts: array().of(contact).min(1).required(),
  functions: array()
    .of(
      object({
        name: label,
        event_date: date.nullable(),
        start_time: time,
        end_time: time,
        guest_count: number().integer().min(0).max(2147483647).nullable(),
        notes: optional,
      })
        .noUnknown()
        .required(),
    )
    .min(1)
    .required(),
  follow_ups: array()
    .of(
      object({ ...reminder, recipient_key: label })
        .noUnknown()
        .required(),
    )
    .min(1)
    .required(),
})
  .noUnknown()
  .required();

export type CreateEvent = InferType<typeof createSchema>;
export type SaveResult = { event_id: string; replayed: boolean };

export function parseEvent(input: unknown): CreateEvent {
  const event = createSchema.validateSync(input, { strict: true });
  const keys = new Set(event.contacts.map((c) => c.key));
  if (
    keys.size !== event.contacts.length ||
    event.contacts.filter((c) => c.is_primary).length !== 1 ||
    event.follow_ups.some((f) => !keys.has(f.recipient_key))
  )
    throw new Error("invalid_contacts");
  return {
    ...event,
    contacts: event.contacts.map((c) => ("phone" in c ? { ...c, phone: normalizePhone(c.phone) } : c)),
  };
}
