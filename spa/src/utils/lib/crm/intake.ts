import { validSource, type SourceDraft } from "./inquirySource";
import { pricingAnswers, type PricingDraft } from "./pricing";
import { functionInput, type FunctionDraft } from "./functions";
export type { FunctionDraft } from "./functions";
import moment from "moment-timezone";
import type { MatchDecision } from "./matching";
import { hasProgressText, CrmInputError, parseEvent, type CreateEvent } from "./contracts";

import { validRole, type ContactDraft } from "./contactDraft";
export { mobile, type ContactDraft } from "./contactDraft";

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
  SourceDraft &
  Pick<CreateEvent, "request_id" | "owner_staff_id" | "received_on"> & {
    bride_name: string;
    form_number: string;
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
    channel: null,
    referral_source: null,
    bride_name: "",
    form_number: "",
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

// Only the unsaved inquiry can drop an option. Saved offers keep every version.
export function removeIntakeOption(draft: IntakeDraft, optionId: string, replacementId?: string): IntakeDraft {
  const book = draft.quotes;
  if (!book) return draft;
  const options = book.options.filter((option) => option.option_id !== optionId);
  if (options.length === book.options.length) return draft;

  // Conversion hides the original text. Never bring a discarded price back as a plain estimate.
  if (!options.length) return { ...draft, quotes: undefined, estimate: "", estimateOptionId: undefined };

  const current = book.current_option_id === optionId ? replacementId : book.current_option_id;
  if (!current || !options.some((option) => option.option_id === current)) return draft;
  return {
    ...draft,
    quotes: { current_option_id: current, options },
    ...(draft.estimateOptionId === optionId && { estimate: "", estimateOptionId: undefined }),
  };
}

// Omit unanswered fields from review, the update notice and the existing blank submission.
export function inquiryDetails(draft: IntakeDraft) {
  const bride = draft.bride_name.trim();
  const form = draft.form_number.trim();
  if (!bride && !form) return undefined;
  return {
    ...(bride && { bride_name: bride }),
    ...(form && { form_number: form }),
  };
}

export function toCreateEvent(draft: IntakeDraft): CreateEvent {
  if (!validSource(draft)) throw new CrmInputError("channel");
  if (!draft.contacts.every(validRole)) throw new CrmInputError("relationship");
  return parseEvent({
    request_id: draft.request_id,
    owner_staff_id: draft.owner_staff_id,
    received_on: draft.received_on,
    referral_source: draft.referral_source,
    channel: draft.channel,
    ...inquiryDetails(draft),
    ...pricingAnswers(draft),
    ...(hasProgressText(draft.progress_note) && { progress_note: draft.progress_note }),
    contacts: draft.contacts.map(
      ({ key, is_primary, relationship, full_name, phone, existing_person_id }) => {
        const role = { key, is_primary, relationship };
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
