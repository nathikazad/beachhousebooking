import assert from "node:assert/strict";
import { presentActivity } from "../src/utils/lib/crm/activity";
import { changeFunction } from "../src/utils/lib/crm/functions.server";
import { getEventWithHistory as getEvent } from "./crm-record";
import type { EventRecord } from "../src/utils/lib/crm/reads";
import type { FixtureSession, Race } from "./crm-integration";

export async function testFunctions(
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
  shared: EventRecord,
  record: EventRecord,
  race: Race,
) {
  assert(a.staff && b.staff);
  const target = { eventId: shared.id, revision: shared.revision };
  const value = {
    name: "Sangeet",
    event_date: "2027-02-13",
    start_time: "18:00",
    end_time: "22:00",
    guest_count: 100,
    notes: "Family arrives at 5 pm",
  };
  const add = { ...target, action: "add", value };
  await assert.rejects(changeFunction(outsider.token, add), { code: "42501" });
  await assert.rejects(
    changeFunction(b.token, { ...add, action: "edit", functionId: record.functions[0].id }),
    { code: "CR003" },
  );
  assert.equal(await changeFunction(a.token, add), 2);
  await assert.rejects(changeFunction(a.token, add), { code: "CR003" });
  const added = await getEvent(b.client, shared.id);
  assert(added && added.functions.length === 3);
  const functionId = added.functions[2].id;
  const edit = {
    ...target,
    revision: 2,
    action: "edit",
    functionId,
    value: { ...value, guest_count: 110 },
  };
  assert.equal(await changeFunction(b.token, edit), 3);
  const edited = await getEvent(a.client, shared.id);
  assert(edited);
  assert.equal(edited.functions[2].guest_count, 110);
  assert.deepEqual(edited.functions.slice(0, 2), shared.functions);
  const remove = { ...target, revision: 3, action: "delete", functionId };
  assert.equal(await changeFunction(a.token, remove), 4);
  const removed = await getEvent(b.client, shared.id);
  assert.deepEqual(removed?.functions, shared.functions);
  const undo = { ...remove, revision: 4, action: "restore" };
  await assert.rejects(changeFunction(b.token, undo), { code: "CR003" });
  await assert.rejects(changeFunction(a.token, { ...undo, functionId: shared.functions[0].id }), {
    code: "CR003",
  });
  assert.equal(await changeFunction(a.token, undo), 5);
  await assert.rejects(changeFunction(a.token, undo), { code: "CR003" });
  const restored = await getEvent(a.client, shared.id);
  assert(restored);
  assert.deepEqual(restored.functions, edited.functions);
  for (const key of [
    "stage",
    "owner_staff_id",
    "received_on",
    "channel",
    "referral_source",
    "form_number",
    "bride_name",
    "budget_paise",
    "notes",
    "created_by",
    "request_id",
  ] as const) {
    assert.equal(restored[key], shared[key]);
  }
  restored.history.slice(1).forEach((entry, index) => {
    assert.deepEqual(entry.details, { revision: index + 2, function_id: functionId, name: value.name });
  });
  const actors = new Map([[a.staff.id, a.staff.display_name], [b.staff.id, b.staff.display_name]]);
  const activities = presentActivity(restored, restored.history.slice(1), actors);
  assert.deepEqual(
    activities.map(({ content, actor }) => [content.type === "change" && content.title, actor]),
    [
      ["Function added", a.staff.display_name],
      ["Function edited", b.staff.display_name],
      ["Function deleted", a.staff.display_name],
      ["Function restored", a.staff.display_name],
    ],
  );
  assert(!JSON.stringify(activities).includes(value.notes));
  assert.deepEqual(restored.contacts, shared.contacts);
  assert.deepEqual(restored.follow_ups, shared.follow_ups);
  assert.deepEqual(
    restored.history.slice(1).map((h) => [h.kind, h.actor_staff_id]),
    [
      ["function_added", a.staff.id],
      ["function_edited", b.staff.id],
      ["function_deleted", a.staff.id],
      ["function_restored", a.staff.id],
    ],
  );
  assert.equal(await changeFunction(a.token, { ...remove, revision: 5 }), 6);
  const [, conflict] = await race(
    a.staff.auth_user_id,
    "select crm_private.change_function($1,6,'delete',$2,null) as result",
    [shared.id, shared.functions[0].id],
    [shared.id, shared.functions[1].id],
  );
  assert.equal(conflict, "CR003");
  await assert.rejects(
    changeFunction(a.token, { ...remove, revision: 7, functionId: shared.functions[1].id }),
    { code: "23514" },
  );
  const last = await getEvent(b.client, shared.id);
  assert.deepEqual(last?.functions, [shared.functions[1]]);
  assert(last && last.revision === 7);
  const remaining = last.functions[0];
  const cleared = {
    name: remaining.name,
    guest_count: 0,
    event_date: null,
    start_time: null,
    end_time: null,
    notes: null,
  };
  await changeFunction(a.token, {
    ...edit,
    functionId: remaining.id,
    revision: 7,
    value: { ...value, name: remaining.name },
  });
  await changeFunction(a.token, { ...edit, functionId: remaining.id, revision: 8, value: cleared });
  const zero = await getEvent(b.client, shared.id);
  assert.deepEqual(zero?.functions, [{ ...remaining, ...cleared }]);
  await changeFunction(a.token, {
    ...edit,
    functionId: remaining.id,
    revision: 9,
    value: { ...cleared, guest_count: null },
  });
  const unknown = await getEvent(b.client, shared.id);
  assert.equal(unknown?.functions[0].guest_count, null);
  console.log("Function access, cross-event rejection, edits, restore, audit and concurrent removals passed");
}
