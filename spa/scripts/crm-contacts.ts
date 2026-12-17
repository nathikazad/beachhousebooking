import { changeFollowUp } from "../src/utils/lib/crm/followUps.server";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { changeContact } from "../src/utils/lib/crm/contacts.server";
import { createEvent } from "../src/utils/lib/crm/events.server";
import { searchEvents } from "../src/utils/lib/crm/eventSearch";
import { listSearchContacts } from "../src/utils/lib/crm/searchContacts";
import { getEventWithHistory as getEvent } from "./crm-record";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";

type Race = (
  subject: string,
  sql: string,
  first: unknown[],
  second: unknown[],
  secondSql?: string,
) => Promise<unknown[]>;

export async function contactChecks(
  client: SupabaseClient,
  token: string,
  secondRep: string,
  outsider: string,
  actor: string,
  subject: string,
  race: Race,
) {
  const phone = "9660012345";
  const planner = { full_name: "Demo Planner", phone, relationship: "Planner" };
  const work = (recipient_key: string, day: number) => ({
    recipient_key,
    assignee_staff_id: actor,
    action: "call" as const,
    due_at: `2027-02-${day}T09:00:00+05:30`,
    note: "Keep " + day,
  });
  const input: CreateEvent = {
    request_id: randomUUID(),
    owner_staff_id: actor,
    channel: "call",
    received_on: "2026-12-17",
    contacts: [
      { key: "p", is_primary: true, ...planner },
      { key: "b", is_primary: false, full_name: "Demo Bride", phone: "9660012346" },
    ],
    functions: [{ name: "Reception" }],
    follow_ups: [work("p", 10), work("p", 11), work("p", 12), work("b", 13)],
  };
  const { event_id } = await createEvent(token, input);
  const load = async (id = event_id) => {
    const event = await getEvent(client, id);
    assert(event);
    return event;
  };
  const initial = await load();
  const [p, b] = initial.contacts;
  assert.equal(p.relationship, planner.relationship);
  const add = {
    event_id,
    operation: "add",
    revision: 1,
    ...planner,
    full_name: "Different person",
    phone: "+919660012345",
  };
  await assert.rejects(changeContact(outsider, add), { code: "42501" });
  await assert.rejects(changeContact(token, { ...add, phone: "123" }), { code: "invalid_input" });
  for (const extra of [{ responsibilities: 1 }, { responsibilities: null, unknown: true }])
    await assert.rejects(changeContact(token, { ...add, ...extra }), { code: "invalid_input" });
  const lookup = await changeContact(token, add);
  assert("matches" in lookup);
  assert.deepEqual(lookup.matches, [{ id: p.person_id, name: planner.full_name }]);
  const reviewed = lookup.matches;
  await assert.rejects(changeContact(token, { ...add, choice: { reviewed, person_id: b.person_id } }), {
    code: "CR003",
  });
  await assert.rejects(changeContact(token, { ...add, choice: { reviewed, person_id: p.person_id } }), {
    code: "23505",
  });
  assert.deepEqual(await load(), initial);
  const distinct = { ...add, choice: { reviewed, person_id: null } };
  assert.deepEqual(await changeContact(token, { ...distinct, responsibilities: null }), { revision: 2 });
  await assert.rejects(changeContact(token, distinct), { code: "CR003" });
  const third = (await load()).contacts.find((c) => c.id !== p.id && c.id !== b.id)!;
  assert.notEqual(third.person_id, p.person_id);
  assert.equal(third.person.phone_e164, p.person.phone_e164);

  const other = (
    await createEvent(token, {
      ...input,
      request_id: randomUUID(),
      contacts: [
        input.contacts[1],
        { key: "p", is_primary: true, full_name: "Second bride", phone: "9660012347" },
      ],
    })
  ).event_id;
  const link = { ...add, event_id: other, relationship: "Family" };
  const refreshed = await changeContact(token, { ...link, choice: { reviewed, person_id: p.person_id } });
  assert("matches" in refreshed && refreshed.matches.length === 2);
  await changeContact(token, { ...link, choice: { reviewed: refreshed.matches, person_id: p.person_id } });
  const shared = await load(other);
  const relative = shared.contacts.find((c) => c.person_id === p.person_id)!;
  assert.equal(relative.relationship, "Family");

  const edit = {
    event_id,
    operation: "edit",
    ...planner,
    revision: 2,
    contact_id: p.id,
    make_primary: false,
    relationship: "Coordinator",
  };
  await assert.rejects(changeContact(token, { ...edit, contact_id: relative.id }), { code: "CR003" });
  await changeContact(token, { ...edit, responsibilities: "Music" });
  assert.doesNotMatch(JSON.stringify((await load()).history), /responsibilities|Music/);
  assert.equal((await load()).contacts[0].person_id, p.person_id);
  const remove = { event_id, operation: "unlink", contact_id: p.id, revision: 3, moves: [] };
  await assert.rejects(changeContact(token, { ...remove, responsibilities: null }), { code: "invalid_input" });
  await assert.rejects(changeContact(token, remove), { code: "22023" });
  const promote = {
    ...edit,
    revision: 3,
    contact_id: b.id,
    full_name: b.person.full_name,
    phone: b.person.phone_e164,
    relationship: "Bride",
    make_primary: true,
  };
  const sql = "select crm_private.change_contact($1) as result";
  const [won, lost] = await race(
    subject,
    sql,
    [JSON.stringify(promote)],
    [JSON.stringify({ ...remove, contact_id: b.id })],
  );
  assert.deepEqual([won, lost], [{ revision: 4 }, "CR003"]);
  const after = await load();
  assert.deepEqual(
    after.contacts.filter((c) => c.is_primary).map((c) => c.id),
    [b.id],
  );
  assert.deepEqual(after.follow_ups, initial.follow_ups);
  assert.equal(after.contacts.find((c) => c.id === p.id)?.relationship, "Coordinator");
  const [done, first, second, unrelated] = after.follow_ups;
  await changeFollowUp(token, {
    event_id,
    revision: after.revision,
    operation: "complete",
    request_id: randomUUID(),
    work_id: done.id,
    item: null,
  });
  const before = await load();
  const moves = [
    { work_id: first.id, recipient_id: b.id },
    { work_id: second.id, recipient_id: third.id },
  ];
  const unlink = { ...remove, revision: 5, moves };
  for (const invalid of [
    [],
    moves.slice(1),
    [moves[0], moves[0]],
    [...moves, { work_id: unrelated.id, recipient_id: b.id }],
    [moves[0], { ...moves[1], recipient_id: relative.id }],
    [moves[0], { ...moves[1], recipient_id: p.id }],
  ]) {
    await assert.rejects(changeContact(token, { ...unlink, moves: invalid }), { code: "22023" });
  }
  assert.deepEqual(await load(), before);
  const [, badReplacement] = await race(
    subject,
    sql,
    [JSON.stringify(unlink)],
    [event_id, unrelated.id, JSON.stringify({ ...work("p", 14), recipient_contact_id: p.id })],
    "select crm_private.complete_follow_up($1,$2,$3) as result",
  );
  assert.equal(badReplacement, "23503");
  const final = await load();
  assert.equal(final.revision, 6);
  assert.equal(final.contacts.length, 2);
  assert(!final.contacts.some((c) => c.id === p.id));
  assert.equal(final.history.at(-1)?.kind, "contact_unlinked");
  assert.equal(final.history.at(-1)?.actor_staff_id, actor);
  assert.deepEqual(
    final.follow_ups,
    before.follow_ups.map((f) => {
      const moved = moves.find((m) => m.work_id === f.id);
      return moved
        ? { ...f, recipient_contact_id: moved.recipient_id, linked_recipient_id: moved.recipient_id }
        : f;
    }),
  );
  assert.deepEqual(await load(other), shared);
  // Re-linking does not repurpose a completed work item's original recipient.
  await changeContact(token, {
    ...link,
    event_id,
    revision: 6,
    choice: { reviewed: refreshed.matches, person_id: p.person_id },
  });
  const relinked = (await load()).contacts.find((c) => c.person_id === p.person_id)!;
  assert.notEqual(relinked.id, p.id);
  await changeContact(token, {
    ...edit,
    revision: 7,
    contact_id: relinked.id,
    full_name: "Corrected locally",
  });
  assert.notEqual((await load()).contacts.find((c) => c.id === relinked.id)?.person_id, p.person_id);
  assert.deepEqual(await load(other), shared);
  // Different events, same previously unseen mobile. The second staff
  // member must review the just-created person before adding another.
  const fresh = { ...add, revision: 8, phone: "+919660012348" };
  const competing = { ...fresh, event_id: other, revision: shared.revision };
  const [added, review] = await race(subject, sql, [JSON.stringify(fresh)], [JSON.stringify(competing)]);
  assert.deepEqual(added, { revision: 9 });
  const addedPerson = (await load()).contacts.find((c) => c.person.phone_e164 === fresh.phone)!;
  assert.deepEqual(review, { matches: [{ id: addedPerson.person_id, name: fresh.full_name }] });
  assert.deepEqual(await load(other), shared);
  assert(review && typeof review === "object" && "matches" in review);
  const selected = { ...competing, choice: { reviewed: review.matches, person_id: addedPerson.person_id } };
  const correction = {
    ...edit,
    revision: 9,
    contact_id: addedPerson.id,
    phone: fresh.phone,
    full_name: "Revised name",
  };
  await changeContact(secondRep, correction);
  const changed = await changeContact(token, selected);
  assert.deepEqual(changed, { matches: [{ id: addedPerson.person_id, name: correction.full_name }] });
  await changeContact(secondRep, { ...correction, revision: 10, phone: "+919660012349" });
  await assert.rejects(changeContact(token, selected), { code: "CR003" });
  assert.deepEqual(await load(other), shared);
  // A new read sees the other rep's correction. Sharing a phone neither
  // combines events nor drops the second matching person on the same event.
  const links = await listSearchContacts(client, actor);
  const events = [{ id: event_id }, { id: other }];
  for (const query of [correction.full_name, "9660012349"]) {
    const result = searchEvents(events, links, query);
    assert.deepEqual(result.events, [{ id: event_id }]);
    assert.deepEqual(result.matchedNames.get(event_id), [correction.full_name]);
  }
  assert.deepEqual(searchEvents(events, links, fresh.phone).events, []);
  const byPhone = searchEvents(events, links, phone);
  assert.deepEqual(byPhone.events, events);
  assert.deepEqual(byPhone.matchedNames.get(event_id)?.sort(), ["Corrected locally", add.full_name]);
  assert.deepEqual(byPhone.matchedNames.get(other), [planner.full_name]);
  // A rep editing an outstanding reminder must not resurrect the former
  // recipient or overwrite a transfer made since they opened the editor.
  const staleTask = {
    event_id,
    revision: 5,
    operation: "edit",
    request_id: randomUUID(),
    work_id: first.id,
    item: {
      recipient_contact_id: p.id,
      assignee_staff_id: actor,
      action: "call",
      due_at: first.due_at,
      note: first.note,
    },
  };
  await assert.rejects(changeFollowUp(secondRep, staleTask), { code: "CR003" });
  await assert.rejects(changeFollowUp(secondRep, { ...staleTask, revision: 11 }), { code: "23503" });
  const reassigned = {
    ...staleTask,
    revision: 11,
    item: { ...staleTask.item, recipient_contact_id: third.id },
  };
  await changeFollowUp(secondRep, reassigned);
  const checked = await load();
  assert.equal(checked.contacts[0].id, b.id);
  assert.equal(checked.follow_ups.find((f) => f.id === first.id)?.recipient_contact_id, third.id);
  assert.deepEqual(
    checked.follow_ups.find((f) => f.id === unrelated.id),
    unrelated,
  );
  // The former recipient's identity is frozen even if the only remaining
  // event corrects their mobile to a number already used by a different person.
  await changeContact(secondRep, {
    ...edit,
    event_id: other,
    revision: shared.revision,
    contact_id: relative.id,
    phone: b.person.phone_e164,
  });
  const corrected = (await load(other)).contacts.find((c) => c.id === relative.id)!;
  assert.equal(corrected.person_id, p.person_id);
  assert.notEqual(corrected.person_id, b.person_id);
  assert.equal(corrected.person.phone_e164, b.person.phone_e164);
  const preserved = await load();
  assert.deepEqual(preserved, checked);
  const activity = preserved.history.find((entry) => entry.kind === "contact_unlinked");
  const { person, ...membership } = p;
  assert.deepEqual(activity?.details, {
    before: { ...membership, relationship: "Coordinator", is_primary: false },
    before_phone_e164: person.phone_e164,
    name: p.person.full_name,
    contact_id: p.id,
    moves,
    revision: 6,
  });
  // Exercise an actual capped PostgREST embed. Only the final page has work
  // for the departing person. Earlier items have identical times.
  const longEvent = await createEvent(token, {
    ...input,
    request_id: randomUUID(),
    contacts: [
      { ...input.contacts[0], phone: "9660012351" },
      { ...input.contacts[1], phone: "9660012352" },
    ],
    follow_ups: [...Array.from({ length: 100 }, () => work("p", 20)), work("b", 21)],
  });
  const paged = await load(longEvent.event_id);
  assert.equal(new Set(paged.follow_ups.map((f) => f.id)).size, 101);
  const last = paged.follow_ups[100];
  assert.equal(last.recipient_contact_id, paged.contacts[1].id);
  await changeContact(token, {
    event_id: paged.id,
    revision: paged.revision,
    operation: "unlink",
    contact_id: paged.contacts[1].id,
    moves: [{ work_id: last.id, recipient_id: paged.contacts[0].id }],
  });
  const transferred = await load(paged.id);
  assert.deepEqual(transferred.follow_ups.slice(0, 100), paged.follow_ups.slice(0, 100));
  assert.equal(transferred.follow_ups[100].recipient_contact_id, paged.contacts[0].id);
  console.log("Contact matches, concurrent promotion/unlink, reminder transfers and shared history passed");
}
