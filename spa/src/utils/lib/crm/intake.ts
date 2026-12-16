import { pricingAnswers, type PricingDraft } from "./pricing";
import { functionInput, type FunctionDraft } from "./functions";
export type { FunctionDraft } from "./functions";
import moment from "moment-timezone";
import type { MatchDecision } from "./matching";
import { hasProgressText, normalizePhone, CrmInputError, parseEvent, type CreateEvent } from "./contracts";

export function mobile(value: string) {
  try {
    return normalizePhone(value);
  } catch {
    return null;
  }
}

export type ContactDraft = {
  key: string;
  full_name: string;
  phone: string;
  is_primary: boolean;
  relationship: string;
  responsibilities?: string;
  /** Legacy BH-31 conversion only. For fresh intake keep phone and name,
   * and send explicit identities separately in MatchDecision. */
  existing_person_id?: string;
};

export type FollowUpDraft = {
  key: string;
  recipient_key: string;
  assignee_staff_id: string;
  action: CreateEvent["follow_ups"][number]["action"];
  due_date: string;
  due_time: string;
  note: string;
};

export type IntakeDraft = PricingDraft &
  Pick<CreateEvent, "request_id" | "owner_staff_id" | "received_on"> & {
    channel: CreateEvent["channel"] | null;
    form_number?: string;
    bride_name?: string;
    referral_source: string;
    contacts: ContactDraft[];
    progress_note: string;
    functions: FunctionDraft[];
    follow_ups: FollowUpDraft[];
  };

export const indiaDay = (now: Date, days = 0) =>
  moment.tz(now, "Asia/Kolkata").add(days, "days").format("YYYY-MM-DD");

export function defaultFollowUp(now: Date, staffId: string, primaryKey: string): FollowUpDraft {
  return {
    key: crypto.randomUUID(),
    recipient_key: primaryKey,
    assignee_staff_id: staffId,
    action: "call",
    due_date: indiaDay(now, 1),
    due_time: "10:00",
    note: "",
  };
}

export function newIntake(now: Date, staffId: string): IntakeDraft {
  const primaryKey = crypto.randomUUID();
  return {
    request_id: crypto.randomUUID(),
    owner_staff_id: staffId,
    received_on: indiaDay(now),
    channel: "call",
    referral_source: "",
    contacts: [{ key: primaryKey, full_name: "", phone: "", is_primary: true, relationship: "" }],
    functions: [],
    progress_note: "",
    budget: "",
    estimate: "",
    next_promise: "",
    notes: "",
    follow_ups: [defaultFollowUp(now, staffId, primaryKey)],
  };
}

export function toCreateEvent(draft: IntakeDraft): CreateEvent {
  return parseEvent({
    request_id: draft.request_id,
    owner_staff_id: draft.owner_staff_id,
    received_on: draft.received_on,
    referral_source: draft.referral_source,
    channel: draft.channel,
    form_number: draft.form_number,
    bride_name: draft.bride_name,
    ...pricingAnswers(draft),
    ...(hasProgressText(draft.progress_note) && { progress_note: draft.progress_note }),
    contacts: draft.contacts.map(
      ({ key, is_primary, relationship, responsibilities, full_name, phone, existing_person_id }) => {
        const role = { key, is_primary, relationship, responsibilities };
        return existing_person_id ? { ...role, existing_person_id } : { ...role, full_name, phone };
      },
    ),
    functions: draft.functions.map(functionInput),
    follow_ups: draft.follow_ups.map(
      ({ recipient_key, assignee_staff_id, action, due_date, due_time, note }) => ({
        recipient_key,
        assignee_staff_id,
        action,
        due_at: `${due_date}T${due_time}:00+05:30`,
        note,
      }),
    ),
  });
}

// Intake keeps every number available for the transaction's final match check.
// Only the server turns a confirmed person into a BH-31 ID-only contact.
export function toInquiryCommand(draft: IntakeDraft, match?: MatchDecision) {
  const event = toCreateEvent(draft);
  const contacts = event.contacts.map((contact, index) => {
    if ("existing_person_id" in contact) throw new CrmInputError(`contacts[${index}].existing_person_id`);
    return contact;
  });
  return { ...event, contacts, match };
}
export type InquiryCommand = ReturnType<typeof toInquiryCommand>;
