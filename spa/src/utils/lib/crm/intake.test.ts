import { functionDraft } from "./functions";
import { repLabels } from "./labels";
import { expect, it } from "vitest";
import { PROGRESS_LIMIT } from "./contracts";
import { defaultFollowUp, newIntake, toCreateEvent, toInquiryCommand } from "./intake";
import { plainQuote } from "./quotes";

const now = new Date("2026-12-31T18:31:00Z");
const rep = crypto.randomUUID();
function call() {
  const draft = newIntake(now, rep);
  draft.channel = "call";
  Object.assign(draft.contacts[0], { full_name: " Demo ", phone: "09876543210" });
  draft.functions.push({ ...functionDraft(), name: "Wedding" });
  return draft;
}

it("submits at most one quote independently of budget and the number of functions", () => {
  const draft = call();
  draft.functions.push({ ...functionDraft(), name: "Dinner" });
  draft.budget = "320000";
  expect(toInquiryCommand(draft)).not.toHaveProperty("quote");
  draft.quote = plainQuote(0);
  const command = toInquiryCommand(draft);
  expect(command).toMatchObject({ budget_paise: 32000000, quote: plainQuote(0) });
  expect(command.functions).toHaveLength(2);
  expect(command).not.toHaveProperty("estimate_paise");
  expect(command).not.toHaveProperty("quotes");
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
