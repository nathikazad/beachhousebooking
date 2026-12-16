import { getEventWithHistory as getEvent } from "./crm-record";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import type { NextApiRequest, NextApiResponse } from "next";
import events from "../src/pages/api/crm/events";
import matchesApi from "../src/pages/api/crm/matches";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseEvent, parseSectionEdit, type CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent, editNotes } from "../src/utils/lib/crm/events.server";
import { writeContact } from "../src/utils/lib/crm/contacts.server";
import { checkInquiry, saveInquiry, saveMatchedInquiry } from "../src/utils/lib/crm/matching.server";
import type { MatchDecision } from "../src/utils/lib/crm/matching";

type Session = { client: SupabaseClient; token: string };

// Run the actual Pages handlers with the isolated Auth and database clients.
async function post(handler: typeof events, token: string, body: unknown) {
  const req = { method: "POST", headers: { authorization: "Bearer " + token }, body } as NextApiRequest;
  const result: { status?: number; body?: unknown } = {};
  const res = {
    setHeader() {},
    status(code: number) {
      result.status = code;
      return this;
    },
    json(value: unknown) {
      result.body = value;
    },
  } as unknown as NextApiResponse;
  await handler(req, res);
  return result;
}

// Keep one transaction open until pg_blocking_pids proves the competing
// operation is waiting, including the case where the number had no row to lock.
async function contend<T>(
  subject: string,
  write: (db: Client) => Promise<T>,
  event: CreateEvent,
  match?: MatchDecision,
  whileBlocked?: (holder: Client) => Promise<void>,
) {
  const [a, b] = [0, 1].map(() => new Client({ connectionString: process.env.DATABASE_URL }));
  try {
    for (const db of [a, b]) {
      await db.connect();
      await db.query("begin");
      await db.query("set local statement_timeout='8s'");
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: subject })]);
    }
    const pid = (await b.query("select pg_backend_pid() as pid")).rows[0].pid;
    const first = await write(a);
    const other = saveMatchedInquiry(b, event, match)
      .then(async (saved) => {
        await b.query("commit");
        return saved;
      })
      .catch((e: { code?: string }) => e.code);
    const deadline = Date.now() + 5000;
    while (
      !(await a.query("select pg_backend_pid() = any(pg_blocking_pids($1)) as blocked", [pid])).rows[0]
        .blocked
    )
      assert(Date.now() < deadline, "Competing save did not wait on the first transaction");
    await whileBlocked?.(a);
    await a.query("commit");
    return { first, other: await other };
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
}

async function compete(subject: string, event: CreateEvent, match?: MatchDecision) {
  const { first, other } = await contend(
    subject,
    (db) => saveMatchedInquiry(db, event, match),
    { ...event, request_id: randomUUID() },
    match,
  );
  assert.equal(other, "CR003");
  return first;
}

// Hold only the person row so this proves the identity check even without
// the advisory phone lock taken by a cooperating contact editor.
async function verifyCorrections(a: Session, subject: string, event: CreateEvent) {
  const contact = { key: "a", full_name: "Original caller", phone: "9876500102", is_primary: true };
  const input = parseEvent({ ...event, contacts: [contact], request_id: randomUUID() });
  const created = await saveInquiry(a.token, input);
  const original = await checkInquiry(a.token, [contact]);
  const personId = original.people[0].id;
  for (const phone of ["+919876500102", "+919876500103"]) {
    const review = await checkInquiry(a.token, [contact]);
    const { other } = await contend(
      subject,
      (db) =>
        db.query("update public.crm_people set full_name='Corrected caller',phone_e164=$2 where id=$1", [
          personId,
          phone,
        ]),
      { ...input, request_id: randomUUID() },
      {
        snapshot: review.snapshot,
        people: [{ key: "a", kind: "existing", personId }],
        event: { kind: "create" },
      },
    );
    assert.equal(other, "CR003");
    const fresh = await checkInquiry(a.token, [{ ...contact, phone }]);
    assert.deepEqual(fresh.people, [{ id: personId, name: "Corrected caller", phone }]);
    assert.deepEqual(
      fresh.events.map((row) => row.id),
      [created.event_id],
    );
  }
  assert.deepEqual((await checkInquiry(a.token, [contact])).people, []);

  // The integrated editor holds the larger number. Matching must take the
  // smaller number first, despite the order of contacts in the draft.
  const saved = await getEvent(a.client, created.event_id);
  assert(saved);
  const selected = { ...contact, phone: "+919876500103" };
  const corrected = { ...selected, phone: "+919876500104" };
  const smaller = { key: "b", full_name: "Other caller", phone: "+919876500101", is_primary: false };
  const choice = { key: "a", kind: "existing", personId } as const;
  for (const phone of [selected.phone, corrected.phone]) {
    const contacts = [selected, smaller];
    const review = await checkInquiry(a.token, contacts);
    const target = review.events[0];
    const { eventId, revision, ...edit } = parseSectionEdit({
      eventId: target.id,
      revision: target.revision,
      section: "contact",
      child_id: saved.contacts[0].id,
      full_name: "Updated by rep",
      phone,
      relationship: null,
      responsibilities: null,
    });
    assert.equal(edit.section, "contact");
    const { other } = await contend(
      subject,
      (db) =>
        writeContact(db, {
          operation: "edit",
          event_id: eventId,
          revision,
          contact_id: edit.child_id,
          make_primary: false,
          full_name: edit.full_name,
          phone: edit.phone,
          relationship: edit.relationship,
          responsibilities: edit.responsibilities,
        }),
      { ...input, contacts, request_id: randomUUID() },
      { snapshot: review.snapshot, people: [choice, { key: "b", kind: "new" }], event: { kind: "create" } },
      async (holder) => {
        const probe = await holder.query("select pg_try_advisory_xact_lock(hashtextextended($1,6)) as free", [
          smaller.phone,
        ]);
        assert.equal(probe.rows[0].free, false);
      },
    );
    assert.equal(other, "CR003");
    const fresh = await checkInquiry(a.token, [{ ...contact, phone }, smaller]);
    assert.deepEqual(fresh.people, [{ id: personId, name: edit.full_name, phone }]);
    assert.deepEqual(
      fresh.events.map((row) => row.id),
      [created.event_id],
    );
  }

  // Only a new review may link the corrected person. A BH-31 replay proves
  // the precise ID-only contact payload matches the stored creation hash.
  const review = await checkInquiry(a.token, [corrected]);
  const command = { ...input, request_id: randomUUID() };
  const linked = await saveInquiry(a.token, {
    ...command,
    contacts: [corrected],
    match: { snapshot: review.snapshot, people: [choice], event: { kind: "create" } },
  });
  const replay = await createEvent(a.token, {
    ...command,
    contacts: [{ key: "a", is_primary: true, existing_person_id: personId }],
  });
  assert.deepEqual(replay, { ...linked, replayed: true });
  assert.deepEqual((await getEvent(a.client, linked.event_id))?.contacts[0].person_id, personId);
}

export async function verifyMatches(
  a: Session,
  b: Session,
  outsider: Session,
  subject: string,
  base: CreateEvent,
) {
  const planner = {
    key: "a",
    full_name: "Dev Planner",
    phone: "9123456789",
    relationship: "Planner",
    is_primary: true,
  };
  const sister = {
    key: "b",
    full_name: "Asha",
    phone: "9198765432",
    relationship: "Sister",
    is_primary: false,
  };
  const event = parseEvent({
    ...base,
    request_id: randomUUID(),
    contacts: [planner],
    follow_ups: [base.follow_ups[0]],
    notes: "Original",
    budget_paise: 250000,
    functions: [{ name: "Wedding", event_date: "2027-03-23" }],
  });
  const save = (token: string, input: CreateEvent, decision?: MatchDecision) =>
    saveInquiry(token, { ...input, match: decision });
  await assert.rejects(checkInquiry(outsider.token, [planner]), { code: "42501" });
  await assert.rejects(save(outsider.token, event), { code: "42501" });
  assert.deepEqual((await checkInquiry(a.token, [planner])).people, []);
  const first = await compete(subject, event);
  assert.deepEqual(await save(a.token, event), { ...first, replayed: true });
  const original = await getEvent(a.client, first.event_id);
  assert(original);
  const second = {
    ...event,
    request_id: randomUUID(),
    contacts: [{ ...sister, key: "a", is_primary: true }],
  };
  const other = await save(a.token, second);
  const otherRecord = await getEvent(a.client, other.event_id);
  assert(otherRecord);

  const found = await checkInquiry(b.token, [planner]);
  assert.deepEqual(found.people, [
    { id: original.contacts[0].person_id, name: planner.full_name, phone: "+919123456789" },
  ]);
  assert.deepEqual(await post(matchesApi, b.token, [planner]), { status: 200, body: found });
  assert.deepEqual(await post(matchesApi, outsider.token, [planner]), {
    status: 403,
    body: { kind: "denied" },
  });
  const reuse = { key: "a", kind: "existing", personId: found.people[0].id } as const;
  const separate: MatchDecision = { snapshot: found.snapshot, people: [reuse], event: { kind: "create" } };
  const another = { ...event, request_id: randomUUID() };
  assert.deepEqual(await post(events, b.token, another), { status: 409, body: { kind: "stale" } });
  const next = await save(b.token, another, separate);
  assert.deepEqual(await save(b.token, another, separate), { ...next, replayed: true });
  assert.equal((await getEvent(b.client, next.event_id))?.contacts[0].person_id, reuse.personId);
  await assert.rejects(save(b.token, { ...another, request_id: randomUUID() }, separate), { code: "CR003" });

  const contacts = [
    { ...planner, relationship: "Mother", responsibilities: "Decor" },
    sister,
    { ...sister, key: "c", full_name: "Ravi", relationship: "Brother" },
  ];
  const matches = await checkInquiry(b.token, contacts);
  assert.deepEqual(
    matches.events.map((e) => e.id).sort(),
    [first.event_id, other.event_id, next.event_id].sort(),
  );
  const target = matches.events.find((e) => e.id === first.event_id)!;
  assert.deepEqual(target.people, [{ id: reuse.personId, relationship: "Planner" }]);
  assert.equal(target.functions[0].date, "2027-03-23");
  assert(target.owner && target.primary === planner.full_name);
  const update: MatchDecision = {
    snapshot: matches.snapshot,
    people: [
      reuse,
      { key: "b", kind: "existing", personId: otherRecord.contacts[0].person_id },
      { key: "c", kind: "new" },
    ],
    event: { kind: "update", eventId: first.event_id, revision: target.revision },
  };
  const incoming = parseEvent({
    ...base,
    request_id: randomUUID(),
    contacts,
    notes: "More details",
    budget_paise: 0,
    owner_staff_id: base.follow_ups[1].assignee_staff_id,
    functions: [{ name: "Sangeet" }],
  });
  await assert.rejects(
    save(b.token, incoming, { ...update, event: { kind: "update", eventId: randomUUID(), revision: 1 } }),
    { code: "CR003" },
  );
  await assert.rejects(
    save(b.token, incoming, {
      ...update,
      people: [{ ...reuse, personId: otherRecord.contacts[0].person_id }, ...update.people.slice(1)],
    }),
    { code: "invalid_input" },
  );
  await assert.rejects(
    save(
      b.token,
      { ...incoming, follow_ups: [{ ...base.follow_ups[0], assignee_staff_id: randomUUID() }] },
      update,
    ),
    { code: "CR004" },
  );
  assert.deepEqual(await getEvent(b.client, first.event_id), original);
  const added = await compete(subject, incoming, update);
  assert.deepEqual(added, { event_id: first.event_id, replayed: false });
  assert.deepEqual(await save(a.token, incoming, update), { ...added, replayed: true });
  assert.deepEqual(
    await post(events, a.token, { ...incoming, match: { ...update, event: { kind: "create" } } }),
    { status: 409, body: { kind: "changed_retry", event_id: first.event_id } },
  );
  await assert.rejects(save(a.token, { ...incoming, notes: "Changed" }, update), {
    code: "CR002",
    eventId: first.event_id,
  });
  const result = await getEvent(b.client, first.event_id);
  assert(result);
  assert.equal(result.revision, 2);
  assert.equal(result.owner_staff_id, original.owner_staff_id);
  assert.equal(result.notes, original.notes);
  assert.equal(result.budget_paise, original.budget_paise);
  assert.deepEqual(result.contacts[0], original.contacts[0]);
  assert.equal(result.contacts.length, 3);
  assert.equal(new Set(result.contacts.map((c) => c.person_id)).size, 3);
  assert.equal(result.contacts.filter((c) => c.person.phone_e164 === "+919198765432").length, 2);
  assert.deepEqual(result.functions[0], original.functions[0]);
  assert.equal(result.functions[1].name, "Sangeet");
  assert.equal(result.follow_ups.length, 3);
  assert(
    result.follow_ups.some(
      (f) => f.recipient_contact_id === result.contacts.find((c) => c.person.full_name === "Asha")?.id,
    ),
  );
  assert.deepEqual(result.history[0], original.history[0]);
  assert.equal(result.history.length, 2);
  assert.equal(result.history[1].kind, "inquiry_added");
  assert.equal(result.history[1].actor_staff_id, original.created_by);
  assert.deepEqual((result.history[1].details as { reported_roles: unknown }).reported_roles, [
    { contact_id: original.contacts[0].id, relationship: "Mother", responsibilities: "Decor" },
  ]);
  assert.equal((result.history[1].details as { inquiry: { notes: string } }).inquiry.notes, "More details");
  assert.equal("budget_paise" in (result.history[1].details as { inquiry: object }).inquiry, false);
  assert.deepEqual(await getEvent(a.client, other.event_id), otherRecord);

  const fresh = await checkInquiry(a.token, contacts);
  assert.deepEqual(
    fresh.people
      .filter((p) => p.phone === "+919198765432")
      .map((p) => p.name)
      .sort(),
    ["Asha", "Ravi"],
  );
  assert.deepEqual(fresh.events.find((e) => e.id === other.event_id)?.people, [
    { id: otherRecord.contacts[0].person_id, relationship: "Sister" },
  ]);
  await editNotes(b.token, first.event_id, 2, "Concurrent edit");
  await assert.rejects(
    save(
      a.token,
      { ...incoming, request_id: randomUUID() },
      {
        ...update,
        snapshot: fresh.snapshot,
        event: { kind: "update", eventId: first.event_id, revision: 2 },
      },
    ),
    { code: "CR003" },
  );
  const retry = { ...incoming, request_id: randomUUID(), functions: [{ name: "Dinner" }] };
  const decision: MatchDecision = {
    ...update,
    snapshot: (await checkInquiry(a.token, contacts)).snapshot,
    event: { kind: "update", eventId: first.event_id, revision: 3 },
  };
  const duplicate = await contend(subject, (db) => saveMatchedInquiry(db, retry, decision), retry, decision);
  assert.deepEqual(duplicate.first, added);
  assert.deepEqual(duplicate.other, { ...added, replayed: true });
  const after = await getEvent(a.client, first.event_id);
  assert.equal(after?.revision, 4);
  assert.equal(after?.history.length, 4);
  assert.deepEqual(
    after?.functions.map((f) => f.name),
    ["Wedding", "Sangeet", "Dinner"],
  );
  await verifyCorrections(a, subject, event);
  console.log(
    "Returning planner, shared family number, separate events, atomic append, replays, handler contracts and racing identity corrections passed",
  );
}
