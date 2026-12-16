import { describe, expect, it } from "vitest";
import { dayEnd, groupToday, india, type Reminder } from "./today";
import { parseFollowUpChange } from "./contracts";

const midnight = new Date("2026-12-17T18:30:00Z");
const task = (when: string): Reminder => ({
  due_at: when,
  id: crypto.randomUUID(),
  event_id: crypto.randomUUID(),
  action: "call",
  note: null,
  recipient: { person: { full_name: "Bride" } },
  event: { revision: 1, functions: [] },
});
describe("India work day", () => {
  it("turns over at 18:30 UTC, even across a year boundary", () => {
    const prev = new Date(+midnight - 1);
    expect(dayEnd(prev)).toBe(+midnight);
    expect(india(prev).format("YYYY-MM-DD HH:mm")).toBe("2026-12-17 23:59");
    expect(india(midnight).format("YYYY-MM-DD HH:mm")).toBe("2026-12-18 00:00");
    expect(india("2026-12-31T18:30Z").format("YYYY-MM-DD")).toBe("2027-01-01");
    const first = task(midnight.toISOString());
    const later = task("2026-12-18T00:05+05:30");
    expect(groupToday([first, later], prev)).toEqual({ overdue: [], today: [], wakeAt: +midnight });
    expect(groupToday([first, later], midnight)).toEqual({
      overdue: [],
      today: [first, later],
      wakeAt: +midnight + 1,
    });
    expect(groupToday([first, later], new Date(+midnight + 1))).toEqual({
      overdue: [first],
      today: [later],
      wakeAt: Date.parse(later.due_at) + 1,
    });
    expect(groupToday([], midnight)).toEqual({ overdue: [], today: [], wakeAt: dayEnd(midnight) });
  });
});

const command = {
  operation: "edit",
  request_id: crypto.randomUUID(),
  event_id: crypto.randomUUID(),
  work_id: crypto.randomUUID(),
  revision: 1,
  item: {
    recipient_contact_id: crypto.randomUUID(),
    assignee_staff_id: crypto.randomUUID(),
    action: "send_quote",
    due_at: "2026-12-18T00:05+05:30",
    note: "  revised  ",
  },
};
it("validates the operation without trusting the caller for identity or time zone", () => {
  expect(parseFollowUpChange(command).item?.note).toBe("revised");
  for (const change of [
    { operation: "delete" },
    { work_id: undefined },
    { revision: "1" },
    { actor: "other" },
    { item: null },
    { item: { ...command.item, due_at: "2026-12-18T00:05" } },
    { operation: "add" },
  ])
    expect(() => parseFollowUpChange({ ...command, ...change })).toThrow("invalid_input");
  expect(parseFollowUpChange({ ...command, operation: "complete", item: null }).item).toBeNull();
});
