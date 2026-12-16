import { createSampleCall } from "./crm-call";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { editSection } from "../src/utils/lib/crm/section.server";
import { createClient } from "@supabase/supabase-js";
import {
  findSubmission,
  getCurrentStaff,
  listActiveStaff,
  findPeopleByPhone,
  getEvent,
} from "../src/utils/lib/crm/reads";
import { createEvent, editNotes, completeFollowUp } from "../src/utils/lib/crm/events.server";
import { CreateEvent, parseEvent } from "../src/utils/lib/crm/contracts";
import { listReminders } from "../src/utils/lib/crm/workspace";
import { localPassword, staffFixtures } from "./crm-fixtures";

const browser = () =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

async function login(phone: string) {
  const client = browser();
  const { data, error } = await client.auth.signInWithPassword({ phone, password: localPassword });
  if (error) throw error;
  return { client, token: data.session.access_token, staff: await getCurrentStaff(client) };
}

// Hold the first transaction open until Postgres confirms the second is blocked.
// This distinguishes a real race from two calls that happened to run in order.
async function race(subject: string, sql: string, first: unknown[], second: unknown[], secondSql = sql) {
  const [a, b] = [0, 1].map(() => new Client({ connectionString: process.env.DATABASE_URL }));
  try {
    for (const db of [b, a]) {
      await db.connect();
      await db.query("begin");
      await db.query("set local statement_timeout='8s'");
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: subject })]);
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
    await a.query("commit");
    return [one.rows[0].result, await pending];
  } finally {
    await Promise.all([a.end(), b.end()]);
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
        responsibilities: "Vendors",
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
  assert.deepEqual(await listReminders(a.client, a.staff.id, "2026-12-17"), []);
  const today = await listReminders(a.client, a.staff.id, "2026-12-18");
  assert.equal(today[0].recipient.person.full_name, "Demo Bride");
  assert.equal(today[0].event.functions.length, 2);
  assert.deepEqual((await outsider.client.from("crm_events").select("id")).data, []);
  assert.deepEqual(await listReminders(outsider.client, a.staff.id, "2026-12-19"), []);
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
      notes: null,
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
    parseEvent({ ...input, functions: [{ name: "Haldi", start_time: record.functions[0].start_time }] })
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
  const completed = await completeFollowUp(b.token, id, record.follow_ups[0].id, null);
  assert.deepEqual(completed, { next_id: null, revision: 4 });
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
  await assert.rejects(completeFollowUp(b.token, id, record.follow_ups[1].id), { code: "CR001" });
  console.log("Auth, REST access, retry, cross-owner edits and reload passed");

  const reuse = (person: string) => ({
    ...input,
    request_id: randomUUID(),
    contacts: [{ key: "a", is_primary: true, existing_person_id: person, relationship: "Planner" }],
    follow_ups: [input.follow_ups[0]],
  });
  await assert.rejects(createEvent(b.token, reuse(randomUUID())), { code: "23503" });
  const another = await createEvent(b.token, reuse(record.contacts[0].person_id));
  const shared = await getEvent(a.client, another.event_id);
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
    [
      id,
      record.follow_ups[1].id,
      JSON.stringify({
        recipient_contact_id: record.contacts[0].id,
        action: "visit",
        assignee_staff_id: a.staff.id,
        due_at: "2027-01-01T10:00+05:30",
      }),
    ],
    "select crm_private.complete_follow_up($1,$2,$3) as result",
  );
  const ordered = await getEvent(a.client, id);
  assert.deepEqual(
    ordered?.history.slice(-2).map((h) => h.kind),
    ["notes_edited", "follow_up_completed"],
  );

  const payload = [JSON.stringify(parseEvent({ ...input, request_id: randomUUID() }))];
  const [created, replay] = await race(
    a.staff.auth_user_id,
    "select crm_private.create_event($1) as result",
    payload,
    payload,
  );
  assert.deepEqual(replay, { event_id: created.event_id, replayed: true });
  const wedding = await getEvent(a.client, created.event_id);
  assert(wedding && wedding.history.length === 1 && wedding.follow_ups.length === 2);
  const [, code] = await race(
    b.staff.auth_user_id,
    "select crm_private.complete_follow_up($1,$2) as result",
    [wedding.id, wedding.follow_ups[0].id],
    [wedding.id, wedding.follow_ups[1].id],
  );
  assert.equal(code, "CR001");
  const final = await getEvent(a.client, wedding.id);
  assert.equal(final?.follow_ups.filter((f) => !f.completed_at).length, 1);
  // Assign to a third fixture without any prior work, then try to revoke concurrently.
  const staff = (
    await db.query(
      "insert into crm_staff(auth_user_id,display_name,active) select id,'Temporary',true from auth.users where id not in (select auth_user_id from crm_staff) returning id",
    )
  ).rows[0];
  const assign = parseEvent({
    ...input,
    request_id: randomUUID(),
    follow_ups: [{ ...input.follow_ups[0], assignee_staff_id: staff.id }],
  });
  const [, revocation] = await race(
    a.staff.auth_user_id,
    "select crm_private.create_event($1) as result",
    [JSON.stringify(assign)],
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
    responsibilities: null,
  };
  await assert.rejects(editSection(b.token, { ...contact, child_id: record.contacts[0].id }), {
    code: "CR003",
  });
  assert.equal(await editSection(b.token, contact), 2);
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
    notes: null,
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
    notes: "Bring flowers",
  };
  const [edited, stale] = await race(
    a.staff.auth_user_id,
    "select crm_private.edit_event_section($1,$2,$3) as result",
    [shared.id, 3, JSON.stringify(inquiry)],
    [shared.id, 3, JSON.stringify(inquiry)],
  );
  assert.deepEqual([edited, stale], [4, "CR003"]);
  const afterEdits = await getEvent(b.client, shared.id);
  assert(afterEdits);
  assert.equal(afterEdits.revision, 4);
  assert.equal(afterEdits.contacts[0].person.phone_e164, "+919876543292");
  assert.equal(afterEdits.follow_ups[0].recipient_contact_id, shared.contacts[0].id);
  assert.deepEqual((await getEvent(a.client, id))?.contacts, record.contacts);
  assert.deepEqual(afterEdits.functions[1], shared.functions[1]);
  assert.equal(afterEdits.functions[0].guest_count, 0);
  assert.equal(afterEdits.notes, inquiry.notes);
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
    "select crm_private.complete_follow_up($1,$2,$3) as result",
    [
      shared.id,
      shared.follow_ups[0].id,
      JSON.stringify({
        recipient_contact_id: shared.contacts[0].id,
        action: "visit",
        assignee_staff_id: b.staff.id,
        due_at: "2027-02-01T12:00+05:30",
      }),
    ],
    [shared.id, 4, JSON.stringify({ ...inquiry, notes: "Stale" })],
    "select crm_private.edit_event_section($1,$2,$3) as result",
  );
  assert.equal(staleAfterCompletion, "CR003");
  assert.equal((await getEvent(a.client, shared.id))?.notes, inquiry.notes);
  console.log("Scoped section edits, stale writers, shared identity and timeline refresh passed");
  await createSampleCall(b.client, a.token, a.staff.id, b.staff.id);
  assert.deepEqual(await bookings(), before);
  console.log("Overlapping saves, last two completions and unchanged Booking rows passed");
}
