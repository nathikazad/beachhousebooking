import { it, expect } from "vitest";
import { parseSectionEdit } from "./contracts";
import { editSection } from "./section.server";

const base = { eventId: crypto.randomUUID(), revision: 1, child_id: crypto.randomUUID() };
const person = {
  ...base,
  section: "contact",
  full_name: "  Lee ",
  phone: "98765 43210",
  relationship: "",
};
const fn = {
  ...base,
  section: "function",
  name: "Wedding",
  event_date: null,
  start_time: "17:30:00",
  end_time: "",
  guest_count: 0,
  notes: null,
};
const inquiry = {
  eventId: base.eventId,
  revision: 1,
  section: "inquiry",
  received_on: "2026-12-17",
  channel: "call",
  referral_source: null,
  form_number: null,
  bride_name: null,
};

it("reuses intake normalization while preserving explicit unknown and zero", () => {
  expect(parseSectionEdit(person)).toMatchObject({
    full_name: "Lee",
    phone: "+919876543210",
    relationship: null,
  });
  expect(parseSectionEdit(fn)).toMatchObject({ guest_count: 0, start_time: "17:30", end_time: null });
});
it("keeps event notes out of inquiry edits and accepts function notes", () => {
  expect(parseSectionEdit(inquiry)).toStrictEqual(inquiry);
  expect(parseSectionEdit({ ...fn, notes: "  Outside  " })).toMatchObject({ notes: "Outside" });
});
it("returns a rejected promise for invalid input before checking access", async () => {
  await expect(editSection("", { ...inquiry, received_on: "0000-01-01" })).rejects.toMatchObject({
    code: "invalid_input",
    path: "received_on",
  });
});
it.each([
  { ...person, responsibilities: false },
  { ...person, responsibilities: null, unknown: "private" },
  { ...person, responsibilities: "", relationship: undefined },
  { ...fn, responsibilities: null },
  { ...inquiry, responsibilities: "Decor" },
])("limits legacy compatibility to otherwise valid contact edits", async (input) => {
  await expect(editSection("", input)).rejects.toMatchObject({ code: "invalid_input" });
});
it.each([
  { ...person, phone: "123" },
  { ...person, relationship: undefined },
  { ...person, actor: base.eventId },
  { ...fn, guest_count: -1 },
  { ...fn, event_date: "2027-02-29" },
  { ...fn, event_date: "0000-12-31" },
  { ...inquiry, notes: null },
  { ...inquiry, notes: "Overwrite" },
  { ...inquiry, owner_staff_id: base.eventId },
  { ...fn, revision: "1" },
  { ...fn, section: "inquiry" },
  { ...fn, child_id: undefined },
])("rejects malformed or incomplete section edits", (input) => {
  expect(() => parseSectionEdit(input)).toThrow("invalid_input");
});
