import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FixtureSession, Race } from "./crm-integration";
import { changeFunction } from "../src/utils/lib/crm/functions.server";
import { functionChoices } from "../src/utils/lib/crm/functionChoices";
import { functionDraft, functionInput } from "../src/utils/lib/crm/functions";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import { createEvent } from "../src/utils/lib/crm/events.server";
import { getEventWithHistory as getEvent } from "./crm-record";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";

export async function verifyOvernightAnswers(
  input: CreateEvent,
  writer: FixtureSession,
  other: FixtureSession,
  outsider: SupabaseClient,
  race: Race,
) {
  const { token, staff } = writer;
  assert(staff);
  const reader = other.client;
  const answers = ["yes", "no", "unsure", null] as const;
  const choices = { ...functionChoices(), stay_requested: "no" as const, kitchen: "no" as const };
  const event = {
    ...input,
    request_id: randomUUID(),
    contacts: [{ key: "a", is_primary: true, full_name: "Stay fixture", phone: "9876500109" }],
    follow_ups: [input.follow_ups[0]],
    notes: "Overall event notes",
    functions: answers.map((stay_requested, i) => ({
      name: "Wedding",
      event_date: "2027-02-1" + (5 - i),
      guest_count: 50 + i,
      notes: "Saved schedule " + i,
      choices: { ...choices, stay_requested },
    })),
  };
  const [one, two] = await Promise.all([createEvent(token, event), createEvent(token, event)]);
  assert.equal(one.event_id, two.event_id);
  assert.notEqual(one.replayed, two.replayed);
  const changed = event.functions.map((item, i) =>
    i === 1 ? { ...item, choices: { ...choices, stay_requested: null } } : item,
  );
  await assert.rejects(createEvent(token, { ...event, functions: changed }), { code: "CR002" });
  const saved = await getEvent(reader, one.event_id);
  assert(saved);
  assert.deepEqual(
    saved.functions.map((fn) => fn.choices?.stay_requested),
    answers,
  );
  assert(saved.functions.every((fn) => !("stays" in fn)));
  assert.equal(saved.notes, event.notes);
  assert.equal(saved.quote, undefined);
  const fn = saved.functions[1];
  assert.equal(fn.guest_count, 51);
  const hidden = await outsider.from("crm_function_choices").select("*").eq("function_id", fn.id);
  assert.equal(hidden.error, null);
  assert.deepEqual(hidden.data, []);
  const eventId = saved.id;
  const target = { eventId, functionId: fn.id };
  const value = functionInput(functionDraft(fn));
  const change = { ...target, revision: saved.revision, action: "edit", value };
  const editedRevision = await changeFunction(other.token, {
    ...change,
    value: { ...value, choices: { ...choices, stay_requested: "unsure" } },
  });
  const retained = await getEvent(reader, eventId);
  assert(retained);
  assert.equal(retained.functions[1].choices?.stay_requested, "unsure");
  assert.equal(retained.functions[1].notes, fn.notes);
  assert.equal(retained.functions[1].guest_count, fn.guest_count);
  assert.deepEqual(retained.functions[2], saved.functions[2]);
  await assert.rejects(changeFunction(token, change), { code: "CR003" });

  // The stale function editor cannot reintroduce retired data.
  await assert.rejects(
    changeFunction(token, { ...change, revision: editedRevision, value: { ...value, stays: [] } }),
    { code: "invalid_input" },
  );
  const params = [eventId, editedRevision, fn.id];
  const [edited, conflict] = await race(
    staff.auth_user_id,
    "select crm_private.change_function($1,$2,'edit',$3,$4) as result",
    [...params, JSON.stringify(value)],
    [...params, JSON.stringify({ ...value, choices: { ...choices, stay_requested: "yes" } })],
  );
  assert.equal(conflict, "CR003");
  const removed = await changeFunction(token, { ...target, revision: edited, action: "delete" });
  const undo = { ...target, revision: removed, action: "restore" };
  await assert.rejects(changeFunction(other.token, undo), { code: "CR003" });
  const restored = await changeFunction(token, undo);
  const again = await getEvent(reader, eventId);
  assert.deepEqual(again?.functions, saved.functions);
  assert.equal(again?.history.at(-1)?.kind, "function_restored");

  await changeFunction(token, { ...target, revision: restored, action: "delete" });
  const match = await checkInquiry(token, event.contacts);
  const append = {
    ...event,
    request_id: randomUUID(),
    functions: [{ name: "Wedding" }, { name: "Wedding", choices }],
    match: {
      snapshot: match.snapshot,
      people: [{ key: "a", kind: "existing", personId: match.people[0].id }],
      event: { kind: "update", eventId, revision: match.events[0].revision },
    },
  };
  assert.deepEqual(await saveInquiry(token, append), { event_id: eventId, replayed: false });
  assert.deepEqual(await saveInquiry(token, append), { event_id: eventId, replayed: true });
  const result = await getEvent(reader, eventId);
  assert(result);
  assert.deepEqual(
    result.functions.map((f) => [f.position, f.choices?.stay_requested]),
    [
      [1, "yes"],
      [3, "unsure"],
      [4, null],
      [5, undefined],
      [6, "no"],
    ],
  );
  assert.deepEqual(result.functions[1], saved.functions[2]);
  const added = await changeFunction(token, { eventId, action: "add", revision: result.revision, value });
  const newFunction = (await getEvent(reader, eventId))?.functions.at(-1);
  assert(newFunction);
  assert.equal(newFunction.choices?.stay_requested, "no");
  await changeFunction(token, {
    eventId,
    functionId: newFunction.id,
    revision: added,
    action: "edit",
    value: { ...value, choices: { ...choices, stay_requested: null } },
  });
  const cleared = await getEvent(reader, eventId);
  assert.equal(cleared?.functions.at(-1)?.choices?.stay_requested, null);
  assert.deepEqual(cleared?.functions.slice(0, -1), result.functions);
  console.log(
    "Overnight answers, concurrent replay, access, competing edits, Undo and matched append after gaps passed",
  );
}
