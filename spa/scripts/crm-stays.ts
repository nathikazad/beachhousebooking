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

export async function verifyStays(
  input: CreateEvent,
  writer: FixtureSession,
  other: FixtureSession,
  outsider: SupabaseClient,
  race: Race,
) {
  const { token, staff } = writer;
  assert(staff);
  const reader = other.client;
  const choices = { ...functionChoices(), stay_requested: "yes" as const, kitchen: "no" as const };
  const stays = [
    {
      property: "Glass House",
      guest_count: 15,
      notes: "Family",
      arrival_date: "2027-02-14",
      arrival_time: "23:30",
      departure_date: "2027-02-15",
      departure_time: "00:15",
    },
    { property: "Blue House", guest_count: 0 },
  ];
  const event = {
    ...input,
    request_id: randomUUID(),
    contacts: [{ key: "a", is_primary: true, full_name: "Stay fixture", phone: "9876500109" }],
    follow_ups: [input.follow_ups[0]],
    functions: [
      { name: "Wedding", event_date: "2027-02-15" },
      { name: "Wedding", event_date: "2027-02-14", choices, stays },
      { name: "Wedding", stays: [{ property: "Blue House", guest_count: 8 }] },
    ],
  };
  const [one, two] = await Promise.all([createEvent(token, event), createEvent(token, event)]);
  assert.equal(one.event_id, two.event_id);
  assert.notEqual(one.replayed, two.replayed);
  const changed = event.functions.map((item, i) => (i === 1 ? { ...item, stays: [stays[0]] } : item));
  await assert.rejects(createEvent(token, { ...event, functions: changed }), { code: "CR002" });
  const saved = await getEvent(reader, one.event_id);
  assert(saved);
  assert.deepEqual(
    saved.functions.map((fn) => fn.stays.map((s) => [s.property, s.guest_count])),
    [
      [],
      [
        ["Glass House", 15],
        ["Blue House", 0],
      ],
      [["Blue House", 8]],
    ],
  );
  const fn = saved.functions[1];
  assert.deepEqual(fn.stays[0], {
    ...stays[0],
    function_id: fn.id,
    position: 1,
    arrival_time: "23:30:00",
    departure_time: "00:15:00",
  });
  const hidden = await outsider.from("crm_stays").select("*").eq("function_id", fn.id);
  assert.equal(hidden.error, null);
  assert.deepEqual(hidden.data, []);
  const write = await reader.from("crm_stays").delete().eq("function_id", fn.id);
  assert.equal(write.error?.code, "42501");
  const eventId = saved.id;
  const target = { eventId, functionId: fn.id };
  const value = functionInput(functionDraft(fn));
  const change = { ...target, revision: saved.revision, action: "edit", value };
  const hiddenRevision = await changeFunction(other.token, {
    ...change,
    value: { ...value, choices: { ...choices, stay_requested: "unsure" } },
  });
  const retained = await getEvent(reader, eventId);
  assert(retained);
  assert.equal(retained.functions[1].choices?.stay_requested, "unsure");
  assert.deepEqual(retained.functions[1].stays, fn.stays);
  assert.deepEqual(retained.functions[2], saved.functions[2]);
  await assert.rejects(changeFunction(token, change), { code: "CR003" });

  // A service-only edit from an older client omits stays. Both SQL entry points
  // must use the same private snapshot, including after a competing writer.
  const { stays: omitted, ...schedule } = value;
  const params = [eventId, hiddenRevision, fn.id];
  const [edited, conflict] = await race(
    staff.auth_user_id,
    "select crm_private.change_function($1,$2,'edit',$3,$4) as result",
    [...params, JSON.stringify(schedule)],
    [...params, JSON.stringify({ ...value, stays: [] })],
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
    functions: [{ name: "Wedding" }, { name: "Wedding", choices, stays }],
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
    result.functions.map((f) => [f.position, f.stays.length]),
    [
      [1, 0],
      [3, 1],
      [4, 0],
      [5, 2],
    ],
  );
  assert.deepEqual(result.functions[1], saved.functions[2]);
  const last = result.functions[3];
  assert.deepEqual(
    last.stays,
    fn.stays.map((row) => ({ ...row, function_id: last.id })),
  );
  const added = await changeFunction(token, { eventId, action: "add", revision: result.revision, value });
  const newFunction = (await getEvent(reader, eventId))?.functions.at(-1);
  assert(newFunction);
  assert.deepEqual(
    newFunction.stays,
    fn.stays.map((row) => ({ ...row, function_id: newFunction.id })),
  );
  await changeFunction(token, {
    eventId,
    functionId: newFunction.id,
    revision: added,
    action: "edit",
    value: { ...value, stays: [] },
  });
  const cleared = await getEvent(reader, eventId);
  assert.deepEqual(cleared?.functions.at(-1)?.stays, []);
  assert.deepEqual(cleared?.functions.slice(0, -1), result.functions);
  console.log("Stays, concurrent replay, access, competing edits, Undo and matched append after gaps passed");
}
