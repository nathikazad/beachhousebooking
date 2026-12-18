import { verifyCorrections } from "./crm-corrections";
import { scanIntegration } from "./crm-scan-integration";
import { testReopen } from "./crm-reopen";
import { verifyReview, verifyOwnerDeactivation } from "./crm-review";
import { verifyBookingLinks } from "./crm-booking-links";
import { testOutcomes } from "./crm-outcomes";
import { verifyAppointments } from "./crm-appointments";
import { testSentQuotes } from "./crm-quote-sent";
import { verifyOvernightAnswers } from "./crm-overnight";
import { verifyVisits } from "./crm-visits";
import { quoteIntegration } from "./crm-quotes";
import { testFunctionChoices } from "./crm-function-choices";
import { contactChecks } from "./crm-contacts";
import { photoIntegration } from "./crm-photos-integration";
import { getEventWithHistory as getEvent } from "./crm-record";
import { checkProgress } from "./crm-progress";
import { pricingIntegration } from "./crm-pricing";
import { testFunctions } from "./crm-functions";
import { testFollowUps, verifyIntakeFollowUps } from "./crm-follow-ups";
import { verifyFunctionDates } from "./crm-function-dates";
import { saveInquiry } from "../src/utils/lib/crm/matching.server";
import { verifyMatches } from "./crm-matching";
import { verifyManualInquiry } from "./crm-manual-inquiry";
import { createSampleCall } from "./crm-call";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { editSection } from "../src/utils/lib/crm/section.server";
import { createClient } from "@supabase/supabase-js";
import {
  type EventRecord,
  findSubmission,
  getCurrentStaff,
  listActiveStaff,
  findPeopleByPhone,
} from "../src/utils/lib/crm/reads";
import { changeFollowUp } from "../src/utils/lib/crm/followUps.server";
import { createEvent } from "./crm-legacy-fixture";
import { asStaff, editNotes } from "../src/utils/lib/crm/events.server";
import { CreateEvent, parseEvent } from "../src/utils/lib/crm/contracts";
import { listReminders } from "../src/utils/lib/crm/today";
import { checkEventSearch } from "./crm-search-integration";
import { localPassword, staffFixtures } from "./crm-fixtures";

const browser = () =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

export async function login(phone: string) {
  const client = browser();
  const { data, error } = await client.auth.signInWithPassword({ phone, password: localPassword });
  if (error) throw error;
  return { client, token: data.session.access_token, staff: await getCurrentStaff(client) };
}

// Hold the first transaction open until Postgres confirms the second is blocked.
// This distinguishes a real race from two calls that happened to run in order.
export async function race(
  subject: string,
  sql: string,
  first: unknown[],
  second: unknown[],
  secondSql = sql,
  whileBlocked?: (holder: Client) => Promise<void>,
  secondSubject = subject,
) {
  const [a, b] = [0, 1].map(() => new Client({ connectionString: process.env.DATABASE_URL }));
  try {
    for (const db of [b, a]) {
      await db.connect();
      await db.query("begin");
      await db.query("set local statement_timeout='8s'");
      await db.query("select set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({ sub: db === b ? secondSubject : subject }),
      ]);
    }
    const pid = (await b.query("select pg_backend_pid() as pid")).rows[0].pid;
    const one = await a.query(sql, first);
    const pending = b
      .query(secondSql, second)
      .then(async (result) => {
        await b.query("commit");
        return result.rows[0].result;
      })
      .catch((error) => error.code);
    const deadline = Date.now() + 5000;
    while (
      !(await a.query("select pg_backend_pid() = any(pg_blocking_pids($1)) as blocked", [pid])).rows[0]
        .blocked
    ) {
      assert(Date.now() < deadline, "Second connection did not contend");
    }
    await whileBlocked?.(a);
    await a.query("commit");
    return [one.rows[0].result, await pending];
  } finally {
    await Promise.all([a.end(), b.end()]);
  }
}

export type FixtureSession = Awaited<ReturnType<typeof login>>;
export type Race = typeof race;

const sectionSql = "select crm_private.edit_event_section($1,$2,$3) as result";

async function contactRaces(
  subject: string,
  client: ReturnType<typeof browser>,
  event: EventRecord,
  samePhonePerson: string,
) {
  const [primary, secondary] = event.contacts;
  const correction = (phone: string, revision: number) => [
    event.id,
    revision,
    JSON.stringify({
      section: "contact",
      child_id: primary.id,
      full_name: primary.person.full_name,
      phone,
      relationship: primary.relationship,
    }),
  ];
  const original = primary.person.phone_e164;
  let current = original;
  let revision = event.revision;
  // In both directions, block on the larger phone. The smaller one must already
  // be held, but the event and person must still be available to this transaction.
  for (const next of ["+919876543290", "+919876543209"]) {
    assert.deepEqual(await findPeopleByPhone(client, next), []);
    const [smaller, larger] = [current, next].sort();
    const [, result] = await race(
      subject,
      "select pg_advisory_xact_lock(hashtextextended($1, 6)) as result",
      [larger],
      correction(next, revision),
      sectionSql,
      async (holder) => {
        const probe = await holder.query(
          "select pg_try_advisory_xact_lock(hashtextextended($1, 6)) as free",
          [smaller],
        );
        assert.equal(probe.rows[0].free, false);
        await holder.query("select id from crm_events where id=$1 for update nowait", [event.id]);
        await holder.query("select id from crm_people where id=$1 for update nowait", [primary.person_id]);
      },
    );
    revision++;
    assert.equal(result, revision);
    const saved = await getEvent(client, event.id);
    assert(saved);
    assert.equal(saved.contacts[0].person.phone_e164, next);
    assert.equal(saved.contacts[0].person_id, primary.person_id);
    assert.deepEqual(saved.contacts[1], secondary);
    assert.deepEqual(saved.follow_ups, event.follow_ups);
    current = next;
  }

  // Simulate changes outside the event revision while the correction waits
  // for the event. Each must roll back the revision and history as stale.
  const before = await getEvent(client, event.id);
  assert(before);
  for (const change of ["phone", "link"]) {
    const [, stale] = await race(
      subject,
      "select id as result from crm_events where id=$1 for update",
      [event.id],
      correction("+919876543299", revision),
      sectionSql,
      async (holder) => {
        await holder.query("select id from crm_people where id=$1 for update nowait", [primary.person_id]);
        if (change === "phone") {
          await holder.query("update crm_people set phone_e164=$1 where id=$2", [
            original,
            primary.person_id,
          ]);
        } else {
          await holder.query("update crm_event_contacts set person_id=$1 where id=$2", [
            samePhonePerson,
            primary.id,
          ]);
        }
      },
    );
    assert.equal(stale, "CR003");
    const saved = await getEvent(client, event.id);
    assert(saved);
    assert.equal(saved.revision, revision);
    assert.equal(saved.contacts[0].person.phone_e164, original);
    assert.equal(saved.contacts[0].person_id, change === "phone" ? primary.person_id : samePhonePerson);
    assert.deepEqual(saved.history, before.history);
    assert.deepEqual(saved.follow_ups, before.follow_ups);
  }
}

export async function integration(db: Client) {
  const bookings = async () => (await db.query("select * from public.bookings order by id")).rows;
  const before = await bookings();
  assert.equal(before.length, 4);
  const [a, b, outsider] = await Promise.all([
    ...staffFixtures.map((f) => login(f.phone)),
    login("+919000000001"),
  ]);
  assert(a.staff && b.staff && a.staff.id !== b.staff.id);
  assert.equal(outsider.staff, null);
  assert.equal((await listActiveStaff(a.client)).length, 2);

  const input: CreateEvent = {
    request_id: randomUUID(),
    owner_staff_id: a.staff.id,
    received_on: "2026-12-17",
    channel: "call",
    contacts: [
      { key: "a", is_primary: true, full_name: "Demo Bride", phone: "9876543210", relationship: "Bride" },
      {
        key: "b",
        is_primary: false,
        full_name: "Demo Relative",
        phone: "+919876543210",
      },
    ],
    functions: [
      { name: "Haldi", event_date: "2027-02-12", start_time: "18:30", end_time: "23:00" },
      { name: "Wedding" },
    ],
    follow_ups: [
      {
        recipient_key: "a",
        assignee_staff_id: a.staff.id,
        action: "call",
        due_at: "2026-12-18T00:05:00+05:30",
      },
      {
        recipient_key: "b",
        assignee_staff_id: b.staff.id,
        action: "send_quote",
        due_at: "2026-12-19T10:00:00+05:30",
      },
    ],
  };
  await assert.rejects(createEvent("", input), /staff_access_denied/);
  await assert.rejects(createEvent(outsider.token, input), { code: "42501" });
  const saved = await createEvent(a.token, input);
  assert.equal(saved.replayed, false);
  assert.deepEqual(await createEvent(a.token, input), { ...saved, replayed: true });
  await assert.rejects(createEvent(a.token, { ...input, notes: "Changed" }), { code: "CR002" });
  const id = saved.event_id;
  assert.equal(await findSubmission(a.client, input.request_id), id);
  assert.equal(await findSubmission(b.client, input.request_id), null);
  assert.equal(await findSubmission(outsider.client, input.request_id), null);
  for (const rep of [a, b]) {
    const events = await listTimeline(rep.client, rep.staff!.id);
    assert.equal(events[0].contacts.length, 1);
    assert.equal(events[0].contacts[0].person.full_name, "Demo Bride");
    assert.equal(events[0].owner.display_name, a.staff.display_name);
    assert.equal(events[0].functions[0].event_date, "2027-02-12");
  }
  assert.deepEqual(await listReminders(a.client, a.staff.id, new Date("2026-12-17T00:00:00+05:30")), []);
  const today = await listReminders(a.client, a.staff.id, new Date("2026-12-18T00:00:00+05:30"));
  assert.equal(today[0].recipient?.person.full_name, "Demo Bride");
  assert.equal(today[0].event.functions.length, 2);
  assert.deepEqual((await outsider.client.from("crm_events").select("id")).data, []);
  assert.deepEqual(
    await listReminders(outsider.client, a.staff.id, new Date("2026-12-19T00:00:00+05:30")),
    [],
  );
  await assert.rejects(listTimeline(browser(), a.staff.id), { code: "42501" });
  await assert.rejects(editNotes("", id, 1, "Denied"), { code: "42501" });
  await assert.rejects(editNotes(outsider.token, id, 1, "Denied"), { code: "42501" });
  const record = await getEvent(b.client, id);
  assert(record);
  await assert.rejects(
    editSection(outsider.token, {
      section: "inquiry",
      eventId: id,
      revision: 1,
      received_on: "2026-12-20",
      channel: "call",
      bride_name: null,
      form_number: null,
      referral_source: null,
    }),
    { code: "42501" },
  );
  const timeline = await listTimeline(b.client, b.staff.id);
  assert.equal(timeline.length, 1);
  assert.deepEqual(timeline[0].contacts, [{ person: { full_name: "Demo Bride" } }]);
  assert.equal(timeline[0].owner.display_name, a.staff.display_name);
  assert.equal(timeline[0].functions.length, 2);
  assert.equal(timeline[0].estimatePaise, null);
  await assert.rejects(listTimeline(outsider.client, a.staff.id), { code: "42501" });
  assert.equal(record.owner.display_name, a.staff.display_name);
  assert.equal(record.contacts.length, 2);
  assert(record.contacts[0].is_primary);
  assert.equal(record.functions[0].start_time, "18:30:00");
  assert.equal(
    parseEvent({ ...input, functions: [{ name: "Haldi", event_date: record.functions[0].event_date, start_time: record.functions[0].start_time }] })
      .functions[0].start_time,
    "18:30",
  );
  assert.equal(record.functions[1].name, "Wedding");
  assert.equal(record.functions[1].event_date, null);
  assert.equal(record.history.length, 1);
  assert.equal(record.history[0].actor_staff_id, a.staff.id);
  assert.equal((await findPeopleByPhone(b.client, "9876543210")).length, 2);
  assert.equal(
    record.contacts.find((c) => c.id === record.follow_ups[1].recipient_contact_id)?.person.full_name,
    "Demo Relative",
  );
  assert.equal(new Date(record.follow_ups[0].due_at).toISOString(), "2026-12-17T18:35:00.000Z");

  for (const client of [browser(), outsider.client, a.client]) {
    const read = await client.from("crm_events").select("id");
    if (client === a.client) assert.equal(read.data?.length, 1);
    else if (client === outsider.client) assert.deepEqual(read.data, []);
    else assert.equal(read.error?.code, "42501");
    const write = await client.from("crm_events").update({ notes: "Forbidden" }).eq("id", id);
    assert.equal(write.error?.code, "42501");
    assert.equal((await client.rpc("create_event", { payload: input })).error?.code, "PGRST202");
  }
  assert.equal(await editNotes(b.token, id, 1, "Planner called"), 2);
  await assert.rejects(editNotes(a.token, id, 1, "Stale"), { code: "CR003" });
  assert.equal(await editNotes(a.token, id, 2, "Checked"), 3);
  await assert.rejects(editNotes(b.token, id, 3, undefined as unknown as string), { code: "invalid_input" });
  const complete = (work_id: string, revision: number) =>
    changeFollowUp(b.token, {
      event_id: id,
      work_id,
      revision,
      operation: "complete",
      item: null,
      request_id: randomUUID(),
    });
  const completed = await complete(record.follow_ups[0].id, 3);
  assert.deepEqual(completed, { revision: 4 });
  const updated = await getEvent(a.client, id);
  assert(updated);
  assert.equal(updated.notes, "Checked");
  assert.equal(updated.revision, 4);
  assert.deepEqual(
    updated.history.map((h) => [h.kind, h.actor_staff_id]),
    [
      ["created", a.staff.id],
      ["notes_edited", b.staff.id],
      ["notes_edited", a.staff.id],
      ["follow_up_completed", b.staff.id],
    ],
  );
  assert(updated.history.every((h) => Number.isFinite(Date.parse(h.occurred_at))));
  await assert.rejects(editNotes(a.token, id, 3, "Stale"), { code: "CR003" });
  assert.equal(await editNotes(b.token, id, completed.revision, null), 5);
  assert.equal((await getEvent(a.client, id))?.notes, null);
  assert.equal(updated.owner_staff_id, a.staff.id);
  assert.equal(updated.updated_by, b.staff.id);
  assert.equal(updated.follow_ups[0].completed_by, b.staff.id);
  assert.deepEqual(updated.follow_ups[1], record.follow_ups[1]);
  await assert.rejects(complete(record.follow_ups[1].id, 4), { code: "CR003" });
  console.log("Auth, REST access, retry, cross-owner edits and reload passed");

  const reuse = (person: string) => ({
    ...input,
    request_id: randomUUID(),
    contacts: [{ key: "a", is_primary: true, existing_person_id: person, relationship: "Planner" }],
    follow_ups: [input.follow_ups![0]],
  });
  await assert.rejects(createEvent(b.token, reuse(randomUUID())), { code: "23503" });
  const eventNotes = "Bring flowers";
  const legacy = { ...reuse(record.contacts[0].person_id), notes: eventNotes };
  const another = await createEvent(b.token, legacy);
  // Simulate the pre-matching hash, including its original structured work.
  await db.query("update crm_events set request_hash=sha256(convert_to($1::jsonb::text,'UTF8')) where id=$2", [
    JSON.stringify(parseEvent(legacy)), another.event_id,
  ]);
  assert.deepEqual(await saveInquiry(b.token, legacy), { ...another, replayed: true });
  await assert.rejects(saveInquiry(b.token, { ...legacy, request_id: randomUUID() }), {
    code: "invalid_input",
  });
  const shared = await getEvent(a.client, another.event_id);
  assert.equal(shared?.notes, eventNotes);
  assert.equal(shared?.contacts[0].person_id, record.contacts[0].person_id);
  assert.equal(shared?.contacts[0].relationship, "Planner");
  assert.equal((await findPeopleByPhone(b.client, "9876543210")).length, 2);

  const other = await createEvent(b.token, {
    ...reuse(record.contacts[0].person_id),
    owner_staff_id: b.staff.id,
  });
  assert.equal(await editNotes(a.token, other.event_id, 1, "Confirmed"), 2);
  const reopened = await getEvent(b.client, other.event_id);
  assert.equal(reopened?.owner_staff_id, b.staff.id);
  assert.equal(reopened?.updated_by, a.staff.id);
  assert.equal(reopened?.notes, "Confirmed");

  // The second connection starts first but must appear last in the activity feed.
  await race(
    a.staff.auth_user_id,
    "select crm_private.edit_notes($1,$2,$3) as result",
    [id, 5, "First"],
    [JSON.stringify({event_id:id,work_id:record.follow_ups[1].id,operation:"complete",revision:6,request_id:randomUUID(),item:null})],
    "select crm_private.change_follow_up($1) as result",
  );
  const ordered = await getEvent(a.client, id);
  assert(ordered);
  assert.deepEqual(
    ordered.history.slice(-2).map((h) => h.kind),
    ["notes_edited", "follow_up_completed"],
  );

  const completedRelative = (await listReminders(b.client, b.staff.id, new Date(), true))
    .find((row) => row.id === record.follow_ups[1].id);
  assert.equal(completedRelative?.recipient?.person.full_name, "Demo Relative");

  const payload = [JSON.stringify(parseEvent({ ...input, follow_ups:undefined, request_id: randomUUID() }))];
  const [created, replay] = await race(
    a.staff.auth_user_id,
    "select crm_private.create_event($1) as result",
    payload,
    payload,
  );
  assert.deepEqual(replay, { event_id: created.event_id, replayed: true });
  const wedding = await getEvent(a.client, created.event_id);
  assert(wedding && wedding.history.length === 1 && wedding.follow_ups.length === 0);
  const final=wedding;
  await contactRaces(a.staff.auth_user_id, a.client, final, record.contacts[0].person_id);
  await checkProgress(db, input, a, b, outsider, browser(), race);
  await pricingIntegration(a, b, outsider, race);
  await quoteIntegration(db, a, b, outsider, race);
  // Keep the section and single-function races independent of one another's revisions.
  const separate = await createEvent(b.token, { ...reuse(record.contacts[0].person_id), notes: eventNotes });
  const functionEvent = await getEvent(a.client, separate.event_id);
  assert(functionEvent);
  await testFunctions(a, b, outsider, functionEvent, record, race);

  await testFollowUps(db, race, a, b, outsider, input);
  await verifyMatches(a, b, outsider, a.staff.auth_user_id, input);
  await scanIntegration(db, a, b, outsider.token);
  await verifyOvernightAnswers(input, a, b, outsider.client, race);
  await testFunctionChoices(input, a, b, outsider, race);
  await contactChecks(a.client, a.token, b.token, outsider.token, a.staff.id, a.staff.auth_user_id, race);
  await checkEventSearch(a.token, a.staff.id, b.client, b.staff.id, outsider.client, browser());
  await photoIntegration(db, input, a.token, b.token, outsider.token);
  // Only the reservation, review and correction journeys place holds.
  // Fence every other suite against any Booking write.
  assert.deepEqual(await bookings(), before);
  await verifyBookingLinks(db, input, a, b, outsider);
  const held = await bookings();
  // 9 core and loss, 8 legacy (including one cross-venue Stay), release and removal, 9 contention fixtures.
  assert.equal(held.length, before.length + 26, "Unexpected reservation count after hold and release tests");
  assert.deepEqual(held.slice(0, before.length), before);
  await testSentQuotes(db, input, a, b, outsider);
  await testOutcomes(db, input, a, b, outsider);
  await testReopen(db, input, a, b, outsider);
  await verifyVisits(db, a, b, outsider, browser(), input, race);
  assert.deepEqual(await bookings(), held);
  await verifyReview(a, b, outsider, input, race, db);
  const reviewed = await bookings();
  assert.equal(reviewed.length, held.length + 2);
  assert.deepEqual(reviewed.slice(0, held.length), held);
  await verifyAppointments(db, a, b, outsider, browser(), input, race);
  const reviewedWithVisit = await bookings();
  assert.equal(reviewedWithVisit.length, reviewed.length + 1);
  assert.deepEqual(reviewedWithVisit.slice(0, reviewed.length), reviewed);
  await verifyManualInquiry(a, b, outsider, a.staff.id);
  // Assign to a third fixture without any prior work, then try to revoke concurrently.
  const staff = (
    await db.query(
      "insert into crm_staff(auth_user_id,display_name,active) select id,'Temporary',true from auth.users where id not in (select auth_user_id from crm_staff) returning id, auth_user_id",
    )
  ).rows[0];
  // Deactivate the actor after the lookup, before the shared row lock.
  const [, membershipError] = await race(
    staff.auth_user_id,
    "update crm_staff set active=false where id=$1 returning active as result",
    [staff.id],
    [],
    "select crm_private.require_active(public.crm_current_staff_id()) as result",
  );
  assert.equal(membershipError, "CR004");
  await db.query("update crm_staff set active=true where id=$1", [staff.id]);
  console.log("Concurrent actor revocation rejected at the membership lock");
  await verifyOwnerDeactivation(a, staff.id, input, race);
  const [, revocation] = await race(
    staff.auth_user_id,
    "select crm_private.change_follow_up($1) as result",
    [JSON.stringify({event_id:other.event_id,operation:"add",item:{task:"Call",due_at:"2099-05-18T12:00Z"},revision:2,request_id:randomUUID()})],
    [staff.id],
    "update crm_staff set active=false where id=$1 returning active as result",
  );
  assert.equal(revocation, "23514");
  assert(shared);
  const contact = {
    eventId: shared.id,
    section: "contact",
    revision: 1,
    child_id: shared.contacts[0].id,
    full_name: "Corrected Name",
    phone: "9876543292",
    relationship: "Planner",
  };
  await assert.rejects(editSection(b.token, { ...contact, child_id: record.contacts[0].id }), {
    code: "CR003",
  });
  await assert.rejects(
    editSection(b.token, {
      ...contact,
      eventId: id,
      revision: ordered.revision,
      child_id: record.contacts[1].id,
    }),
    { code: "CR003" },
  );
  assert.equal(await editSection(b.token, { ...contact, responsibilities: "  " }), 2);
  await assert.rejects(editSection(b.token, contact), { code: "CR003" });
  const first = shared.functions[0];
  const change = {
    eventId: shared.id,
    section: "function",
    revision: 2,
    child_id: first.id,
    name: "Reception",
    event_date: "2027-03-01",
    start_time: "12:00",
    end_time: null,
    guest_count: 0,
    notes: "Outside",
  };
  for (const child_id of [shared.functions[1].id, record.functions[0].id])
    await assert.rejects(editSection(a.token, { ...change, child_id }), { code: "CR003" });
  assert.equal(await editSection(a.token, change), 3);
  const inquiry = {
    section: "inquiry",
    received_on: "2026-12-20",
    channel: "walk_in",
    referral_source: "Friend",
    form_number: null,
    bride_name: null,
  };
  await assert.rejects(
    asStaff(a.token, (tx) =>
      tx.query(sectionSql, [shared.id, 3, JSON.stringify({ ...inquiry, notes: null })]),
    ),
    { code: "22023" },
  );
  const [edited, stale] = await race(
    a.staff.auth_user_id,
    sectionSql,
    [shared.id, 3, JSON.stringify(inquiry)],
    [shared.id, 3, JSON.stringify(inquiry)],
  );
  assert.deepEqual([edited, stale], [4, "CR003"]);
  const afterEdits = await getEvent(b.client, shared.id);
  assert(afterEdits);
  assert.equal(afterEdits.revision, 4);
  assert.equal(afterEdits.contacts[0].person.phone_e164, "+919876543292");
  assert.notEqual(afterEdits.contacts[0].person_id, shared.contacts[0].person_id);
  assert.equal(afterEdits.follow_ups[0].recipient_contact_id, shared.contacts[0].id);
  assert.deepEqual((await getEvent(a.client, id))?.contacts, record.contacts);
  assert.deepEqual(afterEdits.functions[1], shared.functions[1]);
  assert.equal(afterEdits.functions[0].guest_count, 0);
  assert.equal(afterEdits.functions[0].notes, change.notes);
  assert.equal(afterEdits.channel, inquiry.channel);
  assert.equal(afterEdits.notes, eventNotes);
  assert.equal(afterEdits.history[1].actor_staff_id, b.staff.id);
  assert.deepEqual(
    afterEdits.history.map((h) => h.kind),
    ["created", "contact_edited", "function_edited", "inquiry_edited"],
  );
  const refreshed = (await listTimeline(a.client, a.staff.id)).find((row) => row.id === shared.id);
  assert.equal(refreshed?.contacts[0].person.full_name, "Corrected Name");
  assert.equal(refreshed.functions.find((f) => f.position === 1)?.event_date, change.event_date);
  const [, staleAfterCompletion] = await race(
    b.staff.auth_user_id,
    "select crm_private.change_follow_up($1) as result",
    [JSON.stringify({event_id:shared.id,work_id:shared.follow_ups[0].id,revision:4,operation:"complete",item:null,request_id:randomUUID()})],
    [shared.id, 4, JSON.stringify({ ...inquiry, bride_name: "Stale" })],
    sectionSql,
  );
  assert.equal(staleAfterCompletion, "CR003");
  const afterCompletion = await getEvent(a.client, shared.id);
  assert.equal(afterCompletion?.notes, eventNotes);
  assert.equal(afterCompletion?.bride_name, inquiry.bride_name);
  console.log("Scoped section edits, stale writers, shared identity and timeline refresh passed");
  const sampleId = await createSampleCall(b.client, a.token, a.staff.id, b.staff.id);
  await verifyIntakeFollowUps(a, b, sampleId);
  assert.deepEqual(await bookings(), reviewedWithVisit);
  assert.deepEqual(reviewedWithVisit.slice(0, before.length), before);
  console.log("Overlapping saves, optional reminders and unchanged existing Booking rows passed");

  await verifyCorrections(db, a, b);
  const corrected = await bookings();
  assert.equal(corrected.length, reviewedWithVisit.length + 4, "Expected four correction holds");
  assert.deepEqual(corrected.slice(0, reviewedWithVisit.length), reviewedWithVisit);
  await verifyFunctionDates(a, b);
}
