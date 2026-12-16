import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { asStaff, createEvent } from "../src/utils/lib/crm/events.server";
import { getCurrentStaff, getEvent } from "../src/utils/lib/crm/reads";
import { listOwnerAppointments, readAppointments } from "../src/utils/lib/crm/appointments";
import { changeAppointment } from "../src/utils/lib/crm/appointments.server";

type Account = { token: string; client: SupabaseClient };
type Race = (
  subject: string,
  sql: string,
  first: unknown[],
  second: unknown[],
  secondSql?: string,
) => Promise<unknown[]>;

export async function verifyAppointments(
  db: Client,
  owner: Account,
  rep: Account,
  outsider: Account,
  anonymous: SupabaseClient,
  input: CreateEvent,
  race: Race,
) {
  const a = await getCurrentStaff(owner.client);
  const b = await getCurrentStaff(rep.client);
  assert(a && b);
  const create = () =>
    createEvent(owner.token, {
      ...input,
      request_id: randomUUID(),
      owner_staff_id: a.id,
      contacts: [
        { key: "v", is_primary: true, full_name: "Appointment fixture", phone: "9876543292" },
        { key: "w", is_primary: false, full_name: "Second contact", phone: "9876543293" },
      ],
      follow_ups: [
        { ...input.follow_ups[0], recipient_key: "v", action: "visit" },
        { ...input.follow_ups[1], recipient_key: "w" },
      ],
    });
  const { event_id } = await create();
  const other = await create();
  const event = async () => (await getEvent(owner.client, event_id))!;
  const initial = await event();
  const plans = () => readAppointments(rep.client, event_id);
  const midnight = new Date("2099-01-01T00:00:00+05:30");
  const today = async (staff = a, now = midnight) =>
    (await listOwnerAppointments(owner.client, staff.id, now)).filter((row) => row.event_id === event_id);
  const plan = {
    operation: "schedule",
    event_id,
    request_id: randomUUID(),
    scheduled_at: "2099-01-01T00:05:00+05:30",
    note: " Gate ",
  };
  const sql = "select crm_private.change_appointment($1) as result";
  await assert.rejects(changeAppointment(outsider.token, plan), { code: "42501" });
  await assert.rejects(changeAppointment(rep.token, { ...plan, scheduled_at: "2020-01-01T12:00Z" }), {
    code: "22023",
  });
  await assert.rejects(
    asStaff(rep.token, (tx) => tx.query(sql, [{ ...plan, scheduled_at: "2099-01-01T00:05" }])),
    { code: "22023" },
  );
  const [first, replay] = await race(
    b.auth_user_id,
    sql,
    [{ ...plan, note: "Gate" }],
    [{ ...plan, note: "Gate" }],
  );
  const saved = await changeAppointment(rep.token, plan);
  assert.deepEqual(first, { ...saved, replayed: false });
  assert.deepEqual(replay, { ...saved, replayed: true });
  assert.equal(saved.replayed, true);
  await assert.rejects(changeAppointment(rep.token, { ...plan, note: "changed" }), { code: "CR002" });
  assert.deepEqual(await readAppointments(outsider.client, event_id), []);
  await assert.rejects(readAppointments(anonymous, event_id), { code: "42501" });
  assert.equal(
    (await rep.client.from("crm_visit_appointments").update({ note: "tamper" }).eq("event_id", event_id))
      .error?.code,
    "42501",
  );
  assert.equal((await plans())[0].scheduler.display_name, b.display_name);
  assert.equal((await today())[0].event.contacts.length, 1);
  assert.equal((await today())[0].event.contacts[0].person.full_name, "Appointment fixture");
  assert.deepEqual(await today(b), []);
  assert.deepEqual(await today(a, new Date(+midnight - 1)), []);
  assert.deepEqual(await today(a, new Date(+midnight + 86400000)), []);
  await db.query("update crm_events set owner_staff_id=$2 where id=$1", [event_id, b.id]);
  assert.deepEqual(await today(), []);
  assert.equal((await today(b))[0].id, saved.appointment_id);
  const sibling = await changeAppointment(rep.token, { ...plan, request_id: randomUUID() });
  const edit = {
    ...plan,
    request_id: randomUUID(),
    operation: "edit",
    version: 1,
    appointment_id: saved.appointment_id,
    scheduled_at: "2099-01-02T00:00:00+05:30",
    note: "Updated",
  };
  const complete = {
    operation: "complete",
    event_id,
    request_id: randomUUID(),
    appointment_id: saved.appointment_id,
    version: 1,
    visited_at: "2025-01-02T15:00:00+05:30",
    note: "Arrived early",
  };
  const [, stale] = await race(a.auth_user_id, sql, [edit], [complete]);
  assert.equal(stale, "CR003");
  assert.equal((await changeAppointment(owner.token, edit)).replayed, true);
  assert.equal((await changeAppointment(rep.token, plan)).replayed, true);
  assert.deepEqual(
    (await today(b)).map((row) => row.id),
    [sibling.appointment_id],
  );
  assert.equal((await today(b, new Date(+midnight + 86400000)))[0].id, saved.appointment_id);
  const before = await event();
  assert.equal(before.revision, initial.revision + 3);
  assert.deepEqual(
    before.history.slice(initial.history.length).map((h) => h.kind),
    ["visit_scheduled", "visit_scheduled", "visit_rescheduled"],
  );
  assert.deepEqual(before.follow_ups, initial.follow_ups);
  await assert.rejects(changeAppointment(owner.token, { ...edit, request_id: randomUUID() }), { code: "CR003" });
  console.log("Appointment access, India owner day, edit race and replay passed");
}
