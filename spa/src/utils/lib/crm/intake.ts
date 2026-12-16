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
  /** Legacy BH-31 conversion only. For fresh intake keep phone and name,
   * and send explicit identities separately in MatchDecision. */
  existing_person_id?: string;
};

export type FunctionDraft = {
  key: string;
  name: string;
  event_date: string;
  start_time: string;
  end_time: string;
  guest_count: string;
  notes: string;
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

export type IntakeDraft = Pick<CreateEvent, "request_id" | "owner_staff_id" | "received_on" | "channel"> & {
  referral_source: string;
  contacts: ContactDraft[];
  functions: FunctionDraft[];
  progress_note: string;
  budget: string;
  notes: string;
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
    functions: [
      {
        key: crypto.randomUUID(),
        name: "",
        event_date: "",
        start_time: "",
        end_time: "",
        guest_count: "",
        notes: "",
      },
    ],
    progress_note: "",
    budget: "",
    notes: "",
    follow_ups: [defaultFollowUp(now, staffId, primaryKey)],
  };
}

// Concatenate the decimal digits before conversion. Even 1.15 * 100 isn't exact.
export function budgetPaise(input: string) {
  const value = input.trim();
  if (!value) return null;
  if (!/^\d+(\.\d{0,2})?$/.test(value)) throw new CrmInputError("budget_paise");
  const [whole, fraction = ""] = value.split(".");
  const amount = Number(whole + fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount)) throw new CrmInputError("budget_paise");
  return amount;
}

export function validGuests(value: string) {
  return !value.trim() || (/^\d+$/.test(value.trim()) && Number(value) <= 2147483647);
}

export function toCreateEvent(draft: IntakeDraft): CreateEvent {
  return parseEvent({
    request_id: draft.request_id,
    owner_staff_id: draft.owner_staff_id,
    received_on: draft.received_on,
    referral_source: draft.referral_source,
    channel: draft.channel,
    notes: draft.notes,
    ...(hasProgressText(draft.progress_note) && { progress_note: draft.progress_note }),
    budget_paise: budgetPaise(draft.budget),
    contacts: draft.contacts.map(
      ({ key, is_primary, relationship, full_name, phone, existing_person_id }) => {
        const role = { key, is_primary, relationship };
        return existing_person_id ? { ...role, existing_person_id } : { ...role, full_name, phone };
      },
    ),
    functions: draft.functions.map(
      ({ name, event_date, start_time, end_time, guest_count, notes }, index) => {
        if (!validGuests(guest_count)) throw new CrmInputError(`functions[${index}].guest_count`);
        return {
          name,
          event_date,
          start_time,
          end_time,
          notes,
          guest_count: guest_count.trim() ? Number(guest_count) : null,
        };
      },
    ),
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
