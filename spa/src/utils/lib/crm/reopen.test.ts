import { expect, it } from "vitest";
import { parseReopen, CrmInputError } from "./contracts";
import { reopenInquiry, restoredStage } from "./reopen.server";
import { presentActivity } from "./activity";

const id = () => crypto.randomUUID();
const item = {
  recipient_contact_id: id(),
  assignee_staff_id: id(),
  action: "call",
  due_at: "2027-01-01T00:05+05:30",
};
const command = {
  event_id: id(),
  revision: 12,
  loss_id: id(),
  request_id: id(),
  owner_staff_id: id(),
  item,
};
it("normalizes every UUID before comparing losses, fingerprinting retries and saving history", () => {
  const mixed = {
    ...command,
    event_id: command.event_id.toUpperCase(),
    request_id: command.request_id.toUpperCase(),
    loss_id: "aBcDeF12-3456-4789-8abc-1234567890ab",
    owner_staff_id: command.owner_staff_id.toUpperCase(),
    item: {
      ...item,
      recipient_contact_id: item.recipient_contact_id.toUpperCase(),
      assignee_staff_id: item.assignee_staff_id.toUpperCase(),
      note: "Call Asha",
    },
  };
  expect(parseReopen(mixed)).toEqual({
    ...command,
    loss_id: "abcdef12-3456-4789-8abc-1234567890ab",
    item: { ...item, note: "Call Asha" },
  });
});
it("rejects invalid commands asynchronously before accessing the database", async () => {
  await expect(
    reopenInquiry("", { ...command, loss_id: null }),
  ).rejects.toMatchObject({
    code: "invalid_input",
    path: "loss_id",
  });
});
it("requires one bounded, dated assignment and rejects client-supplied authority", () => {
  expect(parseReopen(command)).toEqual(command);
  for (const patch of [
    { stage: "new_inquiry" },
    { actor_staff_id: id() },
    { amount_paise: 0 },
    { loss_id: null },
    { owner_staff_id: "" },
    { revision: 0 },
    { item: null },
    { item: { ...item, action: "unknown" } },
    { item: { ...item, assignee_staff_id: "" } },
    { item: { ...item, recipient_contact_id: null } },
    { item: { ...item, due_at: "2026-02-29T10:05Z" } },
    { item: { ...item, due_at: "2027-01-01T00:05" } },
  ])
    expect(() => parseReopen({ ...command, ...patch })).toThrow(CrmInputError);
});
const quote_id = id();
const sent = {
  id: quote_id,
  details: {
    quote_id,
    amount_paise: 0,
    snapshot: { amount_paise: 0, gst: null },
    revision: 9,
  },
};
const before = {
  revision: 10,
  previous_stage: "new_inquiry",
  quote_id: null,
  amount_paise: null,
};
const quoted = {
  ...before,
  previous_stage: "quote_sent",
  quote_id,
  amount_paise: 0,
};
it("uses the actual prior stage including no response before or after sending a zero offer", () => {
  for (const kind of ["inquiry_declined", "no_response"])
    expect(restoredStage({ kind, details: before })).toBe("new_inquiry");
  for (const kind of ["quote_declined", "no_response"])
    expect(restoredStage({ kind, details: quoted }, sent)).toBe("quote_sent");
});
const stale = expect.objectContaining({ code: "CR003" });
it("rejects a pre-quote loss when the event has a sent offer", () => {
  for (const kind of ["inquiry_declined", "no_response"])
    expect(() => restoredStage({ kind, details: before }, sent)).toThrow(stale);
});
it("rejects missing, conflicting or newer quote evidence and unrelated decisions", () => {
  const loss = { kind: "quote_declined", details: quoted };
  expect(() => restoredStage(loss)).toThrow(stale);
  for (const details of [
    { ...sent.details, snapshot: { amount_paise: 1, gst: null } },
    { ...sent.details, quote_id: id() },
    { ...sent.details, revision: quoted.revision },
    { ...sent.details, revision: 8.5 },
  ])
    expect(() => restoredStage(loss, { ...sent, details })).toThrow(stale);
  for (const details of [
    before,
    { ...quoted, quote_id: id() },
    { ...quoted, amount_paise: 1 },
    { ...quoted, revision: 8 },
  ])
    expect(() => restoredStage({ ...loss, details }, sent)).toThrow(stale);
  expect(() =>
    restoredStage({ ...loss, kind: "inquiry_declined" }, sent),
  ).toThrow(stale);
  expect(() => restoredStage({ kind: "converted", details: before })).toThrow(
    stale,
  );
});
it("presents a dated reopening using the saved work even if the contact and task later change", () => {
  const actor = id();
  const [entry] = presentActivity(
    { contacts: [], follow_ups: [] },
    [
      {
        id: id(),
        event_id: command.event_id,
        actor_staff_id: actor,
        kind: "inquiry_reopened",
        occurred_at: "2026-12-31T19:00:00Z",
        details: {
          stage: "quote_sent",
          owner_staff_id: command.owner_staff_id,
          follow_up_id: id(),
          work: { ...item, recipient_name: "Asha" },
        },
      },
    ],
    new Map([
      [actor, "Rep"],
      [command.owner_staff_id, "Owner"],
      [item.assignee_staff_id, "Helper"],
    ]),
  );
  expect(entry.day).toContain("1 Jan 2027");
  expect(entry.content).toMatchObject({
    title: "Inquiry reopened",
    description: expect.stringMatching(
      /Rep.*Quote sent.*Owner.*Call.*Asha.*Helper/,
    ),
  });
});
