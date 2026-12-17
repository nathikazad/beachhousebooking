import { functionDraft } from "./functions";
import { repLabels } from "./labels";
import { expect, it } from "vitest";
import { PROGRESS_LIMIT } from "./contracts";
import { defaultFollowUp, newIntake, removeIntakeOption, toCreateEvent, toInquiryCommand } from "./intake";
import { plainOption, putOption } from "./quotes";

const now = new Date("2026-12-31T18:31:00Z");
const rep = crypto.randomUUID();
function call() {
  const draft = newIntake(now, rep);
  draft.channel = "call";
  Object.assign(draft.contacts[0], { full_name: " Demo ", phone: "09876543210" });
  draft.functions.push({ ...functionDraft(), name: "Wedding" });
  return draft;
}

it("removes only the requested draft option and never guesses a replacement", () => {
  const original = plainOption(105, "Dinner");
  const duplicate = { ...plainOption(105, "Dinner"), revision_note: "Different terms" };
  const other = { ...plainOption(0, "Dinner"), extras: [{ name: "Room", price_paise: null }] };
  const quotes = { current_option_id: original.option_id, options: [original, duplicate, other] };
  const draft = { ...call(), estimate: "1.05", estimateOptionId: original.option_id, quotes };

  expect(removeIntakeOption(draft, crypto.randomUUID())).toBe(draft);
  for (const invalid of [undefined, original.option_id, crypto.randomUUID()]) {
    expect(removeIntakeOption(draft, original.option_id, invalid)).toBe(draft);
  }
  const kept = removeIntakeOption(draft, duplicate.option_id, other.option_id);
  expect(kept.quotes).toEqual({ current_option_id: original.option_id, options: [original, other] });
  expect(removeIntakeOption(kept, duplicate.option_id)).toBe(kept);
  const changed = removeIntakeOption(draft, original.option_id, other.option_id);
  expect(changed.estimateOptionId).toBeUndefined();
  expect(toInquiryCommand(changed)).toMatchObject({
    estimate_paise: 0,
    quotes: { current_option_id: other.option_id, options: [duplicate, other] },
  });
  expect(draft.quotes.options).toEqual([original, duplicate, other]);
  expect(draft.quotes.current_option_id).toBe(original.option_id);
});

it.each([0, 37000055])("clears a converted estimate of %i paise with its last option", (amount) => {
  const option = plainOption(amount, "Original estimate");
  const initial = { ...call(), budget: "100", notes: "Keep this", next_promise: "Call" };
  const draft = {
    ...initial,
    estimate: String(amount / 100),
    estimateOptionId: option.option_id,
    quotes: putOption(undefined, option),
  };
  const cleared = removeIntakeOption(draft, option.option_id);
  expect(cleared.estimate).toBe("");
  expect(cleared.estimateOptionId).toBeUndefined();
  expect(cleared.quotes).toBeUndefined();
  const command = toInquiryCommand(cleared);
  expect(command).toEqual(toInquiryCommand(initial));
  expect(command).not.toHaveProperty("quotes");
  expect(command.estimate_paise).toBeNull();
  expect(toInquiryCommand({ ...cleared, estimate: "0" }).estimate_paise).toBe(0);
});

it("keeps unknowns separate from zero and converts INR without rounding", () => {
  const draft = call();
  expect(toCreateEvent(draft)).toMatchObject({
    received_on: "2027-01-01",
    budget_paise: null,
    owner_staff_id: rep,
    contacts: [{ phone: "+919876543210", full_name: "Demo" }],
    functions: [{ guest_count: null, event_date: null, start_time: null }],
  });
  draft.budget = draft.functions[0].guest_count = "0";
  expect(toCreateEvent(draft)).toMatchObject({
    budget_paise: 0,
    functions: [{ guest_count: 0 }],
  });
  expect(toCreateEvent({ ...draft, budget: "1.15" }).budget_paise).toBe(115);
  expect(toCreateEvent({ ...draft, budget: "90071992547409.91" }).budget_paise).toBe(Number.MAX_SAFE_INTEGER);
  for (const bad of ["90071992547409.92", "-1", "1.123", "1e3", "0x12"])
    expect(() => toCreateEvent({ ...draft, budget: bad }).budget_paise).toThrow();
  for (const bad of ["-2", "1.2", "2147483648", "1e3"]) {
    draft.functions[0].guest_count = bad;
    expect(() => toCreateEvent(draft)).toThrow();
  }
});

it("binds by key even when reordered and never sends edits for a linked person", () => {
  const draft = call();
  const other = crypto.randomUUID();
  const id = crypto.randomUUID();
  draft.contacts.unshift({
    ...draft.contacts[0],
    key: "relative",
    is_primary: false,
    existing_person_id: id,
  });
  draft.follow_ups.push({ ...defaultFollowUp(now, other, "relative"), due_time: "00:05" });
  expect(() => toInquiryCommand(draft)).toThrow("invalid_input");
  const event = toCreateEvent(draft);
  expect(event.contacts[0]).toEqual({
    key: "relative",
    existing_person_id: id,
    is_primary: false,
    relationship: null,
  });
  expect(event.follow_ups[0]).toMatchObject({
    recipient_key: draft.contacts[1].key,
    assignee_staff_id: rep,
    due_at: "2027-01-02T10:00:00+05:30",
  });
  expect(event.follow_ups[1]).toMatchObject({ recipient_key: "relative", assignee_staff_id: other });
  expect(new Date(event.follow_ups[1].due_at).toISOString()).toBe("2027-01-01T18:35:00.000Z");
  expect(toCreateEvent(draft)).toEqual(event);
  expect(call().request_id).not.toBe(event.request_id);
});

it("distinguishes reps with equivalent display labels", () => {
  const names = repLabels([
    { id: "00000000-0000-4000-8000-000011112222", display_name: "Thejas" },
    { id: "00000000-0000-4000-8000-000033334444", display_name: "Tejas" },
  ]);
  expect(names("00000000-0000-4000-8000-000011112222")).toBe("Tejas · 11112222");
  expect(names("00000000-0000-4000-8000-000033334444")).toBe("Tejas · 33334444");
});

it("rejects final save without a function", () => {
  const draft = call();
  draft.functions = [];
  expect(() => toCreateEvent(draft)).toThrow("invalid_input");
});

it("checks raw private update length before trimming and omits blank intake notes", () => {
  const draft = call();
  const command = (progress_note: string) => toInquiryCommand({ ...draft, progress_note });
  for (const blank of ["", " \t\n", "\u200B\u2800"]) expect(command(blank)).not.toHaveProperty("progress_note");
  const text = "a".repeat(PROGRESS_LIMIT - 3) + "\n💬";
  expect(command(text).progress_note).toBe(text);
  expect(() => command(text + "\n")).toThrow("invalid_input");
});

it("omits unknown inquiry details and preserves text without inferring a person", () => {
  const draft = call();
  const blank = toInquiryCommand(draft);
  expect(blank).not.toHaveProperty("bride_name");
  expect(blank).not.toHaveProperty("form_number");
  expect(toInquiryCommand({ ...draft, bride_name: "  ", form_number: "\t" })).toEqual(blank);
  const bride = { ...draft, bride_name: "  மீரா  R.  " };
  expect(toInquiryCommand(bride)).toEqual({ ...blank, bride_name: "மீரா  R." });
  expect(toInquiryCommand({ ...draft, form_number: " 0042 " })).toEqual({ ...blank, form_number: "0042" });
  expect(toInquiryCommand({ ...bride, form_number: " 00/A-12 #B " })).toEqual({
    ...blank,
    bride_name: "மீரா  R.",
    form_number: "00/A-12 #B",
  });
});
