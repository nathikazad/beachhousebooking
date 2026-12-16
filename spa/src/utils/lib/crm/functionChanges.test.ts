import { expect, it } from "vitest";
import { parseFunctionChange } from "./contracts";

const target = { eventId: crypto.randomUUID(), revision: 1, functionId: crypto.randomUUID() };
const value = {
  name: " Haldi ",
  start_time: "09:00:00",
  notes: " ",
  guest_count: 0,
  event_date: null,
  end_time: null,
};

it("normalizes one function without accepting sibling or event fields", () => {
  expect(parseFunctionChange({ ...target, action: "edit", value })).toEqual({
    ...target,
    action: "edit",
    value: {
      name: "Haldi",
      start_time: "09:00",
      notes: null,
      guest_count: 0,
      event_date: null,
      end_time: null,
    },
  });
});

it.each([
  { ...target, action: "edit", value: { name: "Haldi" } },
  { ...target, action: "restore", value },
  { ...target, action: "delete", actor: crypto.randomUUID() },
  { ...target, action: "add", value },
  { ...target, action: "edit", value: { ...value, id: target.functionId } },
  { ...target, action: "edit", value: { ...value, guest_count: -1 } },
  { ...target, action: "edit", value: { ...value, event_date: "2027-02-29" } },
  { ...target, action: "edit", value: { ...value, start_time: "23:64" } },
  { ...target, action: "edit", value: { name: " " } },
  { ...target, action: "edit", value, revision: 0 },
  { ...target, action: "delete", functionId: "" },
  { ...target, action: "toString" },
  null,
])("rejects malformed changes", (input) => expect(() => parseFunctionChange(input)).toThrow("invalid_input"));

it.each(Object.keys(value))("rejects an edit missing only %s", (field) => {
  const incomplete = Object.fromEntries(Object.entries(value).filter(([name]) => name !== field));
  expect(() => parseFunctionChange({ ...target, action: "edit", value: incomplete })).toThrow(
    "invalid_input",
  );
});
