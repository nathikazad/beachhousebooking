import { plainQuote } from "../src/utils/lib/crm/quotes";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { FixtureSession, Race } from "./crm-integration";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import { changeFunction } from "../src/utils/lib/crm/functions.server";
import { functionDraft, functionInput } from "../src/utils/lib/crm/functions";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import sharp from "sharp";
import { beginPhotos, preparePage, putPage, listOriginals } from "../src/utils/lib/crm/photos.server";
import { createEvent } from "./crm-legacy-fixture";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { functionChoices, type FunctionChoices, VENUES } from "../src/utils/lib/crm/functionChoices";
import { getEventWithHistory as getEvent } from "./crm-record";

export async function testFunctionChoices(
  input: CreateEvent,
  writer: FixtureSession,
  reader: FixtureSession,
  outsider: FixtureSession,
  race: Race,
) {
  assert(writer.staff);
  const haldi: FunctionChoices = {
    ...functionChoices(),
    venues: ["Blue House", "Annex", "Daffodil"],
    dj: "no",
    kitchen: "yes",
    valet: "unsure",
    service_notes: "Separate entrance",
  };
  const sangeet: FunctionChoices = {
    ...functionChoices(),
    venues: ["Meadow Lane"],
    dj: "yes",
    kitchen: "yes",
    stay_requested: "yes",
    service_notes: "Sound check",
  };
  const request: CreateEvent = {
    ...input,
    quote: plainQuote(12500000),
    next_promise: "Send menu",
    notes: "Original inquiry",
    request_id: randomUUID(),
    contacts: [{ key: "a", full_name: "Choice fixture", phone: "9876543208", is_primary: true }],
    follow_ups: undefined,
    functions: [
      { name: "Haldi", notes: "Early arrival", choices: haldi },
      { name: "Sangeet", notes: "Evening", choices: sangeet },
      { name: "Wedding" },
    ],
  };
  const reversed = {
    ...request,
    functions: [
      { ...request.functions[0], choices: { ...haldi, venues: [...haldi.venues].reverse() } },
      ...request.functions.slice(1),
    ],
  };
  const attempts = await Promise.all([request, reversed].map((event) => createEvent(writer.token, event)));
  const saved = attempts.find((attempt) => !attempt.replayed);
  assert(saved);
  assert.deepEqual(
    attempts.find((attempt) => attempt.replayed),
    { ...saved, replayed: true },
  );
  await assert.rejects(
    createEvent(writer.token, {
      ...request,
      functions: [
        { ...request.functions[0], choices: { ...haldi, dj: "yes" } },
        ...request.functions.slice(1),
      ],
    }),
    { code: "CR002" },
  );
  const record = await getEvent(reader.client, saved.event_id);
  assert(record);
  const [first, second, third] = record.functions;
  assert.equal(first.notes, "Early arrival");
  assert.deepEqual(functionChoices(first.choices), haldi);
  assert.deepEqual(functionChoices(second.choices), sangeet);
  assert.equal(third.choices, null);
  assert.equal(record.history.length, 1);
  assert.deepEqual(
    (await outsider.client.from("crm_function_choices").select("*").eq("function_id", first.id)).data,
    [],
  );
  for (const { client } of [reader, outsider]) {
    const write = await client.from("crm_function_choices").update({ dj: "yes" }).eq("function_id", first.id);
    assert.equal(write.error?.code, "42501");
  }
  const match = await checkInquiry(writer.token, request.contacts);
  assert.deepEqual(
    match.events[0].functions.map((f) => f.venues),
    [haldi.venues, sangeet.venues, []],
  );
  const append = {
    ...request,
    quote: plainQuote(30000000),
    next_promise: "Send stage layout",
    notes: "Reception inquiry",
    progress_note: "Private update for staff",
    budget_paise: 14000000,
    request_id: randomUUID(),
    functions: [{ name: "Haldi", choices: sangeet }],
    match: {
      snapshot: match.snapshot,
      people: [{ key: "a", kind: "existing", personId: match.people[0].id }],
      event: { kind: "update", eventId: record.id, revision: record.revision, keep_quote: true },
    },
  };
  assert.deepEqual(await saveInquiry(writer.token, append), saved);
  assert.deepEqual(await saveInquiry(writer.token, append), { ...saved, replayed: true });
  const updated = await getEvent(reader.client, record.id);
  assert(updated);
  assert.equal(updated.budget_paise, append.budget_paise);
  assert.equal(updated.estimate_paise, request.quote!.amount_paise);
  assert.equal(updated.next_promise, request.next_promise);
  assert.equal(updated.notes, request.notes);
  assert.deepEqual(
    updated.history.filter((item) => item.kind === "progress_note").map((item) => item.details),
    [{ body: append.progress_note }],
  );
  assert(!JSON.stringify(updated.functions).includes(append.progress_note));
  assert.deepEqual(updated.functions.slice(0, 3), record.functions);
  assert.deepEqual(functionChoices(updated.functions[3].choices), sangeet);

  const target = { eventId: record.id, functionId: second.id };
  const change = {
    ...target,
    action: "edit",
    revision: updated.revision,
    value: functionInput({
      ...functionDraft(second),
      choices: { ...sangeet, venues: ["Daffodil"], valet: "no" },
    }),
  };
  await assert.rejects(changeFunction(outsider.token, change), { code: "42501" });
  const revision = await changeFunction(reader.token, change);
  const edited = await getEvent(writer.client, record.id);
  assert(edited);
  assert.deepEqual(edited.functions[0], first);
  assert.deepEqual(edited.functions[1].choices, { ...second.choices, venues: ["Daffodil"], valet: "no" });
  assert.equal(edited.functions[1].notes, second.notes);
  assert.deepEqual(edited.functions.slice(2), updated.functions.slice(2));
  assert.equal(edited.history.at(-1)?.kind, "function_edited");
  const removed = await changeFunction(writer.token, { ...target, revision, action: "delete" });
  const undo = { ...target, revision: removed, action: "restore" };
  await assert.rejects(changeFunction(reader.token, undo), { code: "CR003" });
  const restored = await changeFunction(writer.token, undo);
  assert.deepEqual((await getEvent(reader.client, record.id))?.functions, edited.functions);
  const params = [record.id, restored, second.id];
  const [, conflict] = await race(
    writer.staff.auth_user_id,
    "select crm_private.change_function_with_choices($1,$2,'edit',$3,$4) as result",
    [...params, JSON.stringify(change.value)],
    [...params, JSON.stringify(functionInput(functionDraft(second)))],
  );
  assert.equal(conflict, "CR003");
  assert.deepEqual((await getEvent(reader.client, record.id))?.functions, edited.functions);
  const afterRace = await getEvent(reader.client, record.id);
  assert(afterRace);
  const allVenues = { ...haldi, venues: [...VENUES] };
  const added = await changeFunction(writer.token, {
    action: "add",
    eventId: record.id,
    revision: afterRace.revision,
    value: { name: "Dinner", choices: allVenues },
  });
  const dinner = (await getEvent(reader.client, record.id))?.functions.at(-1);
  assert(dinner);
  assert.deepEqual(functionChoices(dinner.choices), allVenues);
  // Older clients can still edit the schedule without overwriting newer choices.
  const scheduled = await changeFunction(writer.token, {
    action: "edit",
    eventId: record.id,
    revision: added,
    functionId: dinner.id,
    value: {
      name: "Dinner",
      notes: "Late start",
      start_time: null,
      end_time: null,
      event_date: null,
      guest_count: null,
    },
  });
  assert.deepEqual((await getEvent(reader.client, record.id))?.functions.at(-1), {
    ...dinner,
    notes: "Late start",
  });
  // A gap in the middle must not shift a matched inquiry onto existing functions.
  const next = await changeFunction(writer.token, {
    ...target,
    revision: scheduled,
    action: "delete",
  });
  const beforeAppend = await getEvent(reader.client, record.id);
  assert(beforeAppend);
  const current = await checkInquiry(writer.token, request.contacts);
  assert.deepEqual(current.events[0].functions.at(-1)?.venues, VENUES);
  // Photo versions are checked after the choices, pricing and progress note writes.
  const page = await preparePage(
    await sharp({ create: { width: 8, height: 12, channels: 3, background: "white" } })
      .png()
      .toBuffer(),
  );
  const draft = await asStaff(writer.token, beginPhotos);
  await asStaff(writer.token, (db) => putPage(db, draft, "front", 2, page));
  const afterGap = {
    ...append,
    request_id: randomUUID(),
    progress_note: "After deletion",
    photos: { draft_id: draft, front: 2 },
    functions: [
      { name: "Dinner", choices: sangeet },
      { name: "Dinner", choices: haldi },
    ],
    match: {
      ...append.match,
      snapshot: current.snapshot,
      event: { ...append.match.event, revision: next },
    },
  };
  await assert.rejects(saveInquiry(writer.token, { ...afterGap, photos: { draft_id: draft, front: 1 } }), {
    code: "invalid_input",
    path: "photos.draft",
  });
  assert.deepEqual(await getEvent(reader.client, record.id), beforeAppend);
  assert.deepEqual(await saveInquiry(writer.token, afterGap), saved);
  assert.deepEqual(await asStaff(reader.token, (db) => listOriginals(db, record.id)), [
    { draft_id: draft, sides: ["front"] },
  ]);
  const reviewed = await checkInquiry(writer.token, request.contacts);
  assert(!JSON.stringify(reviewed).includes(draft));
  assert.deepEqual(
    reviewed.events[0].functions.slice(-2).map((f) => f.venues),
    [sangeet.venues, haldi.venues],
  );
  const final = await getEvent(reader.client, record.id);
  assert(final);
  assert.deepEqual(final.functions.slice(0, -2), beforeAppend.functions);
  assert.deepEqual(
    final.functions.slice(-2).map((item) => functionChoices(item.choices)),
    [sangeet, haldi],
  );
  assert.equal(final.estimate_paise, request.quote!.amount_paise);
  assert.equal(final.notes, request.notes);
  console.log("Function choices, matching, notes, replay, access, Undo and competing edits passed");
}
