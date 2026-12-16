import { describe, expect, it } from "vitest";
import { normalizePhone, parseEvent } from "./contracts";

const id = "00000000-0000-4000-8000-000000000001";
const input = {
  request_id: id,
  owner_staff_id: id,
  received_on: "2026-12-17",
  channel: "call",
  contacts: [{ key: "primary", is_primary: true, full_name: "Test", phone: "98765 43210" }],
  functions: [{ name: "Wedding", event_date: null }],
  follow_ups: [
    { recipient_key: "primary", assignee_staff_id: id, action: "call", due_at: "2026-12-18T00:05+05:30" },
  ],
};

describe("CRM first save boundary", () => {
  it.each(["9876543210", "09876543210", "91 98765 43210", "+91 (98765) 43210", "00919876543210"])(
    "normalizes %s",
    (value) => expect(normalizePhone(value)).toBe("+919876543210"),
  );
  it("accepts international mobiles", () => expect(normalizePhone("+44 7911 123456")).toBe("+447911123456"));
  it.each(["", "junk", "+911234567890", "+9998888888888", "9876543210 ext 7"])(
    "rejects invalid additional phone %s",
    (phone) => {
      expect(() =>
        parseEvent({
          ...input,
          contacts: [...input.contacts, { key: "other", is_primary: false, full_name: "Other", phone }],
        }),
      ).toThrow();
    },
  );
  it("preserves null, zero and the entered reminder instant", () => {
    const event = parseEvent({ ...input, budget_paise: 0 });
    expect(event.budget_paise).toBe(0);
    expect(event.functions[0].event_date).toBeNull();
    expect(event.follow_ups).toEqual(input.follow_ups);
  });
  it.each([
    { budget_paise: 1.5 },
    { received_on: "2026-02-29" },
    { created_by: id },
    { functions: [] },
    { follow_ups: [{ ...input.follow_ups[0], due_at: "2026-12-18T00:05" }] },
    { contacts: [{ ...input.contacts[0], existing_person_id: id }] },
  ])("rejects invalid input %o", (patch) => {
    expect(() => parseEvent({ ...input, ...patch })).toThrow();
  });
});
