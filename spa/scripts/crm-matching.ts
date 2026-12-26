import { getEventWithHistory as getEvent } from "./crm-record";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import type { NextApiRequest, NextApiResponse } from "next";
import events from "../src/pages/api/crm/events";
import matchesApi from "../src/pages/api/crm/matches";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseEvent, parseSectionEdit, type CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent, plainQuote } from "./crm-legacy-fixture";
import { asStaff, editNotes } from "../src/utils/lib/crm/events.server";
import { writeContact } from "../src/utils/lib/crm/contacts.server";
import { checkInquiry, saveInquiry, saveMatchedInquiry } from "../src/utils/lib/crm/matching.server";
import type { MatchDecision } from "../src/utils/lib/crm/matching";

type Session = { client: SupabaseClient; token: string };

// Run the actual Pages handlers with the isolated Auth and database clients.
export async function post(handler: typeof events, token: string, body: unknown) {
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

// Seed receipts independently of the new parser to simulate a lost response
// across deployment, including the original create-only request hash.
async function verifyLegacyReceipts(a: Session, base: CreateEvent) {
  const person = {
    key: "a",
    is_primary: true,
    phone: "9876500139",
    full_name: "Old tab",
    relationship: "Planner",
  };
  const event = parseEvent({ ...base, request_id: randomUUID(), contacts: [person] });
  const legacy = { ...event, contacts: [{ ...event.contacts[0], responsibilities: "Music" }] };
  const request = { ...event, contacts: [{ ...person, responsibilities: " Music " }] };
  const id = await asStaff(a.token, async (db) => {
    const { rows } = await db.query("select crm_private.create_event($1) as saved", [JSON.stringify(legacy)]);
    return rows[0].saved.event_id;
  });
  const replay = { status: 200, body: { event_id: id, replayed: true } };
  assert.deepEqual(await post(events, a.token, request), replay);
  const review = await checkInquiry(a.token, [person]);
  const personId = review.people[0].id;
  const match = {
    snapshot: review.snapshot,
    people: [{ key: "a", kind: "existing", personId }],
    event: { kind: "update", eventId: id, revision: 1 },
  };
  const append = { ...legacy, request_id: randomUUID(), notes: "Second inquiry" };
  await asStaff(a.token, async (db) => {
    await db.query("select crm_private.add_inquiry($1,1,$2)", [
      id,
      JSON.stringify({ ...append, contacts: [{ key: "a", existing_person_id: personId }] }),
    ]);
    for (const receipt of [{ event: legacy }, { event: append, match }]) {
      await db.query(
        `insert into crm_private.inquiry_submissions(actor_id,request_id,fingerprint,event_id)
         values(public.crm_current_staff_id(),$1,sha256(convert_to($2::jsonb::text,'UTF8')),$3)`,
        [receipt.event.request_id, JSON.stringify(receipt), id],
      );
    }
  });
  const before = await getEvent(a.client, id);
  assert.equal(before?.revision, 2);
  for (const retry of [request, { ...append, contacts: request.contacts, match }]) {
    assert.deepEqual(await post(events, a.token, retry), replay);
    for (const patch of [{ notes: "Different" }, { contacts: [{ ...person, responsibilities: null }] }]) {
      assert.deepEqual(await post(events, a.token, { ...retry, ...patch }), {
        status: 409,
        body: { kind: "changed_retry", event_id: id },
      });
    }
  }
  assert.deepEqual(await getEvent(a.client, id), before);

  const latest = await checkInquiry(a.token, [person]);
  const next = {
    ...request,
    request_id: randomUUID(),
    contacts: [{ ...request.contacts[0], relationship: "Sibling" }],
    match: { ...match, snapshot: latest.snapshot, event: { ...match.event, revision: 2 } },
  };
  assert.deepEqual(await saveInquiry(a.token, next), { event_id: id, replayed: false });
  assert.deepEqual(await post(events, a.token, next), replay);
  const updated = await getEvent(a.client, id);
  assert.equal(updated?.revision, 3);
  assert.doesNotMatch(JSON.stringify(updated?.history), /responsibilities|Music/);

  const fresh = { ...request, request_id: randomUUID() };
  const contact = { ...person, phone: "9876500149", responsibilities: "  " };
  for (const extra of [{ responsibilities: false }, { unknown: "private" }]) {
    const invalid = { ...fresh, contacts: [{ ...contact, ...extra }] };
    assert.equal((await post(events, a.token, invalid)).status, 400);
  }
  const saved = await saveInquiry(a.token, { ...fresh, contacts: [contact] });
  assert.equal(saved.replayed, false);
  assert.deepEqual(
    await saveInquiry(a.token, { ...fresh, contacts: [{ ...contact, responsibilities: null }] }),
    { ...saved, replayed: true },
  );
  const record = await getEvent(a.client, saved.event_id);
  assert.equal(record?.contacts[0].relationship, "Planner");
  assert.doesNotMatch(JSON.stringify(record), /responsibilities/);
  console.log(
    "Old-tab intake, create and append receipts, normalized retries and changed submissions passed",
  );
}

// Simulate a lost pre-upgrade response independently of the decoder. Both
// kinds of receipt must still match after the selected quote has been edited.
async function verifyRetiredDrafts(a: Session, base: CreateEvent) {
  const person = {
    key: "a",
    is_primary: true,
    phone: "9876500159",
    full_name: "Legacy form",
    relationship: "Planner",
  };
  const event = parseEvent({
    ...base,
    request_id: randomUUID(),
    contacts: [person],
    functions: [{ name: "Dinner" }],
  });
  // The previous editor's rows carried optional extras and deposit terms, never other terms.
  const terms = { ...plainQuote(12000), extras: [], deposit_terms: null };
  const selected = { ...terms, name: "Dinner", option_id: randomUUID(), gst: "included" };
  const other = { ...terms, name: "Lunch", option_id: randomUUID(), gst: "extra" };
  const quotes = { current_option_id: selected.option_id, options: [other, selected] };
  const legacy = {
    ...event,
    follow_ups: [{
      recipient_key: "a", assignee_staff_id: base.owner_staff_id, action: "call",
      due_at: "2027-01-01T12:00+05:30", note: "Confirm number",
    }],
    contacts: [{ ...event.contacts[0], responsibilities: "Kitchen" }],
    functions: [
      { ...event.functions[0], stays: [{ property: "Annex", arrival_time: "14:00", guest_count: 0 }] },
    ],
    estimate_paise: 12000,
    quotes,
  };
  const request = {
    ...legacy,
    quotes: {
      ...quotes,
      options: [
        { ...other, deposit_terms: "" },
        { ...selected, revision_note: "" },
      ],
    },
    contacts: [{ ...person, responsibilities: " Kitchen " }],
    functions: [
      { name: "Dinner", stays: [{ property: " Annex ", arrival_time: "14:00:00", guest_count: 0 }] },
    ],
  };
  const id = await asStaff(a.token, async (db) => {
    const { rows } = await db.query("select crm_private.create_event($1) as saved", [JSON.stringify(event)]);
    const id = rows[0].saved.event_id;
    // Reproduce original receipt bytes and structured work independently of today's writers.
    await db.query("update crm_events set request_hash=sha256(convert_to($1::jsonb::text,'UTF8')) where id=$2",
      [JSON.stringify(legacy), id]);
    await db.query(
      "select crm_private.add_follow_up(event_id,id,$2,public.crm_current_staff_id()) from crm_event_contacts where event_id=$1",
      [id, JSON.stringify(legacy.follow_ups[0])],
    );
    await db.query("select crm_private.save_event_pricing($1,null,$2)", [
      id,
      JSON.stringify({ quote: { ...plainQuote(12000), gst: "included" } }),
    ]);
    return id;
  });
  const success = { status: 200, body: { event_id: id, replayed: true } };
  assert.deepEqual(await post(events, a.token, request), success);
  const found = await checkInquiry(a.token, [person]);
  const match = {
    snapshot: found.snapshot,
    people: [{ key: "a", kind: "existing", personId: found.people[0].id }],
    event: { kind: "update", eventId: id, revision: 1 },
  };
  const append = { ...legacy, request_id: randomUUID() };
  // The immediately preceding editor used one quote and asked whether to
  // retain the old price on a match. Replay its original normalized receipt.
  const single = { ...event, request_id: randomUUID(), quote: plainQuote(0) };
  const keep = { ...match, event: { ...match.event, keep_quote: true } };
  await asStaff(a.token, async (db) => {
    await db.query("select crm_private.add_inquiry($1,1,$2)", [
      id,
      JSON.stringify({
        ...event,
        request_id: append.request_id,
        contacts: [{ key: "a", existing_person_id: found.people[0].id }],
      }),
    ]);
    for (const receipt of [{ event: legacy }, { event: append, match }, { event: single, match: keep }]) {
      await db.query(
        `insert into crm_private.inquiry_submissions(actor_id,request_id,fingerprint,event_id)
         values(public.crm_current_staff_id(),$1,sha256(convert_to($2::jsonb::text,'UTF8')),$3)`,
        [receipt.event.request_id, JSON.stringify(receipt), id],
      );
    }
    await db.query("select crm_private.save_event_pricing($1,2,$2)", [
      id,
      JSON.stringify({ budget_paise: null, quote: plainQuote(15000) }),
    ]);
  });
  const before = await getEvent(a.client, id);
  assert.equal(before?.quotes[0]?.amount_paise, 15000);
  assert.equal(before?.previous_quotes.length, 1);
  const oldTab = { ...single, quote: { ...single.quote, revision_note: "", inclusions: "" }, match: keep };
  assert.deepEqual(await post(events, a.token, oldTab), success);
  for (const change of [{ quote: plainQuote(1) }, { match }]) {
    assert.deepEqual(await post(events, a.token, { ...oldTab, ...change }), {
      status: 409, body: { kind: "changed_retry", event_id: id },
    });
  }
  for (const retry of [request, { ...request, request_id: append.request_id, match }]) {
    assert.deepEqual(await post(events, a.token, retry), success);
    for (const changed of [
      { follow_ups: [] },
      { quotes: { ...quotes, current_option_id: other.option_id } },
      { functions: [{ name: "Dinner", stays: [] }] },
      { contacts: [{ ...person, responsibilities: "Other" }] },
    ]) {
      assert.deepEqual(await post(events, a.token, { ...retry, ...changed }), {
        status: 409,
        body: { kind: "changed_retry", event_id: id },
      });
    }
  }
  assert.deepEqual(await getEvent(a.client, id), before);
  assert.doesNotMatch(JSON.stringify(before), /Annex|responsibilities|Kitchen|option_id/);
  const fresh = { ...request, follow_ups: undefined, request_id: randomUUID(), contacts: [{ ...person, phone: "9876500169" }] };
  assert.equal((await post(events, a.token, fresh)).status, 400);
  const competing = { ...fresh, functions: [{ name: "Dinner", stays: [] }] };
  assert.deepEqual(await post(events, a.token, competing), {
    status: 400,
    body: { kind: "invalid", path: "quote" },
  });
  assert.equal((await checkInquiry(a.token, competing.contacts)).events.length, 0);
  const safe = {
    ...competing,
    quotes: { ...competing.quotes, options: [selected] },
  };
  assert.equal((await post(events, a.token, { ...safe, estimate_paise: 0 })).status, 400);
  assert.equal((await post(events, a.token, { ...safe, quotes: { options: quotes.options } })).status, 400);
  assert.equal((await post(events, a.token, safe)).status, 400);
  assert.equal((await checkInquiry(a.token, safe.contacts)).events.length, 0);
  // A fresh form cannot import even a single old price. Keep the original receipt
  // test above separate from the new intake that intentionally omits the price.
  const { quotes: _oldOffers, estimate_paise: _oldPrice, ...clean } = safe;
  const saved = await saveInquiry(a.token, clean);
  assert(!saved.replayed);
  assert.deepEqual(await saveInquiry(a.token, clean), {
    ...saved,
    replayed: true,
  });
  const record = await getEvent(a.client, saved.event_id);
  assert(record);
  assert.deepEqual(record.quotes, []);
  assert.equal(record.previous_quotes.length, 0);
  assert.equal(record.functions.length, 1);
  const lookup = await checkInquiry(a.token, safe.contacts);
  const priceWithoutConsent = {
    ...safe,
    request_id: randomUUID(),
    match: {
      snapshot: lookup.snapshot,
      people: [{ key: "a", kind: "existing", personId: lookup.people[0].id }],
      event: {
        kind: "update",
        eventId: saved.event_id,
        revision: record.revision,
      },
    },
  };
  assert.deepEqual(await post(events, a.token, priceWithoutConsent), {
    status: 400,
    body: { kind: "invalid", path: "quote" },
  });
  assert.deepEqual(await getEvent(a.client, saved.event_id), record);
  console.log("Legacy receipt replay and rejection of retired quote intake and matched drafts passed");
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
    follow_ups: undefined,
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
    { ...planner, relationship: "Mother" },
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
    ...base, follow_ups: undefined,
    request_id: randomUUID(),
    contacts,
    notes: "More details",
    budget_paise: 0,
    owner_staff_id: base.follow_ups![1].assignee_staff_id,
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
      { ...incoming, follow_ups: [{ ...base.follow_ups![0], assignee_staff_id: randomUUID() }] },
      update,
    ),
    { code: "invalid_input" },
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
  assert.deepEqual(result.follow_ups,[]);
  assert.deepEqual(result.history[0], original.history[0]);
  assert.equal(result.history.length, 2);
  assert.equal(result.history[1].kind, "inquiry_added");
  assert.equal(result.history[1].actor_staff_id, original.created_by);
  assert.deepEqual((result.history[1].details as { reported_roles: unknown }).reported_roles, [
    { contact_id: original.contacts[0].id, relationship: "Mother" },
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
  await verifyLegacyReceipts(a, event);
  await verifyRetiredDrafts(a, event);
  console.log(
    "Returning planner, shared family number, separate events, atomic append, replays, handler contracts and racing identity corrections passed",
  );
}
