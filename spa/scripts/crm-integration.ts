import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { createClient } from "@supabase/supabase-js";
import { getCurrentStaff, listActiveStaff, findPeopleByPhone, getEvent } from "../src/utils/lib/crm/reads";
import { createEvent, editNotes, completeFollowUp } from "../src/utils/lib/crm/events.server";
import { CreateEvent, parseEvent } from "../src/utils/lib/crm/contracts";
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
async function race(subject: string, sql: string, first: unknown[], second: unknown[]) {
  const [a, b] = [0, 1].map(() => new Client({ connectionString: process.env.DATABASE_URL }));
  try {
    for (const db of [a, b]) {
      await db.connect();
      await db.query("begin");
      await db.query("set local statement_timeout='8s'");
      await db.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: subject })]);
    }
    const pid = (await b.query("select pg_backend_pid() as pid")).rows[0].pid;
    const one = await a.query(sql, first);
    const pending = b
      .query(sql, second)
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
    functions: [{ name: "Haldi", event_date: "2027-02-12" }, { name: "Wedding" }],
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
  const record = await getEvent(b.client, id);
  assert(record);
  assert.equal(record.contacts.length, 2);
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
    assert((await client.rpc("create_event", { payload: input })).error);
  }
  assert.equal(await editNotes(b.token, id, 1, "Planner called"), 2);
  await assert.rejects(editNotes(a.token, id, 1, "Stale"), { code: "CR003" });
  assert.equal(await editNotes(a.token, id, 2, "Checked"), 3);
  await completeFollowUp(b.token, id, record.follow_ups[0].id);
  const updated = await getEvent(a.client, id);
  assert(updated);
  assert.equal(updated.owner_staff_id, a.staff.id);
  assert.equal(updated.updated_by, b.staff.id);
  assert.equal(updated.follow_ups[0].completed_by, b.staff.id);
  assert.deepEqual(updated.follow_ups[1], record.follow_ups[1]);
  await assert.rejects(completeFollowUp(b.token, id, record.follow_ups[1].id), { code: "CR001" });
  console.log("Auth, REST access, retry, cross-owner edits and reload passed");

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
  assert.deepEqual(await bookings(), before);
  console.log("Overlapping saves, last two completions and unchanged Booking rows passed");
}
