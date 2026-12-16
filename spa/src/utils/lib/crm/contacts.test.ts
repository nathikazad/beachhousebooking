import { expect, it } from "vitest";
import { contactResult, parseContactChange } from "./contacts";

const event_id = crypto.randomUUID();
const contact_id = crypto.randomUUID();
const add = {
  operation: "add",
  event_id,
  revision: 1,
  full_name: "  Nisha  ",
  phone: "09876543210",
  relationship: " Planner ",
  responsibilities: "  ",
};

it("normalizes new and edited mobiles and keeps roles optional", () => {
  for (const input of [add, { ...add, operation: "edit", contact_id, make_primary: true }]) {
    expect(parseContactChange(input)).toEqual({
      ...input,
      full_name: "Nisha",
      phone: "+919876543210",
      relationship: "Planner",
      responsibilities: null,
    });
  }
});
it.each([
  { phone: "" },
  { phone: "123" },
  { phone: 9876543210 },
  { full_name: "  " },
  { revision: "1" },
  { is_primary: true },
  { existing_person_id: contact_id },
  { actor_staff_id: contact_id },
  { choice: { person_id: contact_id } },
  { choice: { reviewed: [] } },
  { operation: "edit", contact_id },
  { operation: "overwrite" },
])("rejects %j", (patch) => {
  expect(() => parseContactChange({ ...add, ...patch })).toThrow("invalid_input");
});
it("requires an explicit list of replacement recipients", () => {
  const unlink = { event_id, revision: 1, operation: "unlink", contact_id };
  expect(() => parseContactChange(unlink)).toThrow("invalid_input");
  expect(() => parseContactChange({ ...unlink, moves: [{ work_id: crypto.randomUUID() }] })).toThrow(
    "invalid_input",
  );
  expect(parseContactChange({ ...unlink, moves: [] })).toEqual({ ...unlink, moves: [] });
});

it("rejects unexpected saved revisions and malformed match responses", () => {
  expect(() => contactResult({ revision: 1 }, 1)).toThrow("Invalid contact result");
  expect(() => contactResult({ matches: [{ id: contact_id }] }, 1)).toThrow("Invalid contact result");
  expect(contactResult({ matches: [] }, 1)).toEqual({ matches: [] });
});
