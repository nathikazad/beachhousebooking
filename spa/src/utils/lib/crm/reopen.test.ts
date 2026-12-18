import { expect, it } from "vitest";
import { CrmInputError } from "./contracts";
import { changeOpenStage } from "./openStage.server";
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
it("rejects automatic stages, arbitrary owners and reminder payloads before a write", () => {
  const open = { event_id: id(), revision: 1, request_id: id(), stage: "quote_sent" };
  for (const patch of [
    { stage: "lost" }, { stage: "pre_confirmed" }, { stage: "confirmed" },
    { item }, { actor_staff_id: id() }, { owner_staff_id: id() }, { assign_to_me: "yes" },
    { revision: 0 }, { request_id: "invalid" }, { loss_id: id() },
  ]) expect(() => changeOpenStage("", { ...open, ...patch })).toThrow(CrmInputError);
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
    description: expect.stringMatching(/Rep.*Quote sent.*Owner.*Call.*Asha.*Helper/),
  });
});
