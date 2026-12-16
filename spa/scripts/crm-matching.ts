import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseEvent, type CreateEvent } from "../src/utils/lib/crm/contracts";
import { editNotes } from "../src/utils/lib/crm/events.server";
import { checkInquiry, saveInquiry, saveMatchedInquiry } from "../src/utils/lib/crm/matching.server";
import { getEvent } from "../src/utils/lib/crm/reads";
import type { MatchDecision } from "../src/utils/lib/crm/matching";

type Session = { client: SupabaseClient; token: string };

// Keep one committed result pending until pg_blocking_pids proves the competing
// operation is waiting, including the case where the number had no row to lock.
async function compete(subject: string, event: CreateEvent, match?: MatchDecision) {
  const [a, b] = [0, 1].map(() => new Client({ connectionString: process.env.DATABASE_URL }));
  try {
    for (const db of [a, b]) {
      await db.connect();
      await db.query("begin");
      await db.query("set local statement_timeout='8s'");
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: subject })]);
    }
    const pid = (await b.query("select pg_backend_pid() as pid")).rows[0].pid;
    const first = await saveMatchedInquiry(a, event, match);
    const other = saveMatchedInquiry(b, { ...event, request_id: randomUUID() }, match).catch((e) => e.code);
    const deadline = Date.now() + 5000;
    while (
      !(await a.query("select pg_backend_pid() = any(pg_blocking_pids($1)) as blocked", [pid])).rows[0]
        .blocked
    )
      assert(Date.now() < deadline, "No contention on matching number");
    await a.query("commit");
    assert.equal(await other, "CR003");
    return first;
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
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
  assert.equal(found.people.length, 1);
  const reuse = { key: "a", kind: "existing", personId: found.people[0].id } as const;
  const separate: MatchDecision = { snapshot: found.snapshot, people: [reuse], event: { kind: "create" } };
  const another = { ...event, request_id: randomUUID() };
  await assert.rejects(save(b.token, another), { code: "CR003" });
  const next = await save(b.token, another, separate);
  assert.deepEqual(await save(b.token, another, separate), { ...next, replayed: true });
  assert.equal((await getEvent(b.client, next.event_id))?.contacts[0].person_id, reuse.personId);
  await assert.rejects(save(b.token, { ...another, request_id: randomUUID() }, separate), { code: "CR003" });

  const contacts = [planner, sister, { ...sister, key: "c", full_name: "Ravi", relationship: "Brother" }];
  const matches = await checkInquiry(b.token, contacts);
  assert.deepEqual(
    matches.events.map((e) => e.id).sort(),
    [first.event_id, other.event_id, next.event_id].sort(),
  );
  const target = matches.events.find((e) => e.id === first.event_id)!;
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
  await assert.rejects(save(a.token, incoming, { ...update, event: { kind: "create" } }), { code: "CR002" });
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
  assert.equal((result.history[1].details as { inquiry: { notes: string } }).inquiry.notes, "More details");
  assert.equal("budget_paise" in (result.history[1].details as { inquiry: object }).inquiry, false);
  assert.deepEqual(await getEvent(a.client, other.event_id), otherRecord);

  const fresh = await checkInquiry(a.token, contacts);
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
  console.log(
    "Returning planner, shared family number, separate events, atomic append, replays and racing saves passed",
  );
}
