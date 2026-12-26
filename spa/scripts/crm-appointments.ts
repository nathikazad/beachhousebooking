import { functionChoices } from "../src/utils/lib/crm/functionChoices";
import { saveQuote } from "../src/utils/lib/crm/quotes.server";
import { bookingLinks } from "../src/utils/lib/crm/bookingLinks.server";
import { bookingStatus, list, prepare, refresh, slots } from "./crm-reservation-fixtures";
import type { FixtureSession, Race } from "./crm-integration";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { loadVisitIndicators } from "../src/utils/lib/crm/visits";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent } from "./crm-legacy-fixture";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { getEventWithHistory as getEvent } from "./crm-record";
import { getCurrentStaff } from "../src/utils/lib/crm/reads";
import { listOwnerAppointments, readAppointments } from "../src/utils/lib/crm/appointments";
import { changeAppointment } from "../src/utils/lib/crm/appointments.server";

type Account = { token: string; client: SupabaseClient };
export async function verifyAppointments(
  db: Client,
  owner: FixtureSession,
  rep: Account,
  outsider: Account,
  anonymous: SupabaseClient,
  input: CreateEvent,
  race: Race,
) {
  const a = await getCurrentStaff(owner.client);
  const b = await getCurrentStaff(rep.client);
  assert(a && b);
  const create = (overrides: Partial<CreateEvent> = {}) =>
    createEvent(owner.token, {
      ...input,
      ...overrides,
      request_id: randomUUID(),
      owner_staff_id: a.id,
      contacts: [
        { key: "v", is_primary: true, full_name: "Appointment fixture", phone: "9876543292" },
        { key: "w", is_primary: false, full_name: "Second contact", phone: "9876543293" },
      ],
      follow_ups: [
        { ...input.follow_ups![0], recipient_key: "v", action: "visit" },
        { ...input.follow_ups![1], recipient_key: "w" },
      ],
    });
  const { event_id } = await create({ functions: slots("2034-07-20", "2034-07-21").slice(0,1) });
  const other = await create({
    functions: [
      { name: "Reception", guest_count: 8, choices: { ...functionChoices(), stay_requested: "yes" } },
    ],
  });
  const event = async () => (await getEvent(owner.client, event_id))!;
  const initial = await event();
  const summary = async () => (await loadVisitIndicators(owner.client, [event_id])).get(event_id);
  assert.deepEqual(await summary(), { completed: 0, scheduled: false });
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
  const visits = async () =>
    (await db.query("select * from crm_visits where event_id=$1 order by number", [event_id])).rows;
  assert.deepEqual(await visits(), []);
  assert.deepEqual(await summary(), { completed: 0, scheduled: true });
  const before = await event();
  assert.equal(before.revision, initial.revision + 3);
  assert.deepEqual(
    before.history.slice(initial.history.length).map((h) => h.kind),
    ["visit_scheduled", "visit_scheduled", "visit_rescheduled"],
  );
  const done = { ...complete, version: 2 };
  await assert.rejects(changeAppointment(rep.token, { ...done, event_id: other.event_id }), {
    code: "CR003",
  });
  await assert.rejects(changeAppointment(rep.token, { ...done, visited_at: plan.scheduled_at }), {
    code: "22023",
  });
  await assert.rejects(
    asStaff(owner.token, async (tx) => {
      await tx.query(sql, [done]);
      throw Error("roll back after linking");
    }),
    /roll back after linking/,
  );
  assert.deepEqual(await visits(), []);
  assert.equal((await event()).revision, before.revision);
  assert.equal((await plans()).length, 2);
  // Simulate a second rep with a different token and submission key on the blocked connection.
  const [winner, loser] = await race(
    a.auth_user_id,
    sql,
    [done],
    [{ ...done, request_id: randomUUID(), note: "Other staff" }],
    sql,
    undefined,
    b.auth_user_id,
  );
  assert.deepEqual(winner, { appointment_id: saved.appointment_id, replayed: false });
  assert.equal(loser, "CR003");
  assert.equal((await changeAppointment(owner.token, done)).replayed, true);
  await assert.rejects(changeAppointment(owner.token, { ...done, note: null }), { code: "CR002" });
  await assert.rejects(changeAppointment(owner.token, { ...edit, version: 2, request_id: randomUUID() }), {
    code: "CR003",
  });
  const actuals = await visits();
  assert.equal(actuals.length, 1);
  const actual = actuals[0];
  assert.equal(actual.visited_at.toISOString(), new Date(done.visited_at).toISOString());
  assert.equal(actual.note, done.note);
  assert.equal(actual.recorded_by, a.id);
  assert.equal(
    (
      await db.query("select completed_visit_id from crm_visit_appointments where id=$1", [
        saved.appointment_id,
      ])
    ).rows[0].completed_visit_id,
    actual.id,
  );
  await assert.rejects(
    db.query("update crm_visit_appointments set event_id=$1 where id=$2", [
      other.event_id,
      saved.appointment_id,
    ]),
    { code: "23503" },
  );
  assert.deepEqual(await summary(), { completed: 1, scheduled: true });
  assert.deepEqual((await listTimeline(owner.client, a.id)).find((row) => row.id === event_id)?.visit, {
    completed: 1,
    scheduled: true,
  });
  const after = await event();
  assert.equal(after.revision, before.revision + 1);
  assert.deepEqual(after.follow_ups, initial.follow_ups);
  assert.equal(after.history.length, before.history.length + 1);
  const last = after.history.at(-1)!;
  assert.equal(last.kind, "visit_completed");
  assert.equal(last.actor_staff_id, a.id);
  assert.equal((last.details as { visit_id: string }).visit_id, actual.id);
  assert.deepEqual(
    (await plans()).map((p) => p.id),
    [sibling.appointment_id],
  );
  assert.deepEqual(await today(b, new Date(+midnight + 86400000)), []);
  // An equal-time return is a different occurrence.
  await changeAppointment(rep.token, {
    ...complete,
    appointment_id: sibling.appointment_id,
    request_id: randomUUID(),
  });
  assert.deepEqual(
    (await visits()).map((v) => v.number),
    [1, 2],
  );
  assert.deepEqual(await plans(), []);
  const final = await changeAppointment(owner.token, { ...plan, request_id: randomUUID() });
  await changeAppointment(rep.token, {
    ...edit,
    appointment_id: final.appointment_id,
    request_id: randomUUID(),
    scheduled_at: plan.scheduled_at,
    note: "Use the east gate",
  });
  const [corrected] = await plans();
  assert.equal(corrected.scheduler.display_name, a.display_name);
  assert.equal(corrected.note, "Use the east gate");
  assert.equal((await event()).history.at(-1)?.actor_staff_id, b.id);
  const close =
    "update crm_events set stage='lost',revision=revision+1,updated_by=$2 where id=$1 returning id as result";
  const [, closed] = await race(
    a.auth_user_id,
    close,
    [event_id, a.id],
    [
      {
        ...complete,
        appointment_id: final.appointment_id,
        version: corrected.version,
        request_id: randomUUID(),
      },
    ],
    sql,
  );
  assert.equal(closed, "CR003");
  assert.deepEqual(await summary(), { completed: 2, scheduled: false });
  assert.deepEqual(await plans(), []);
  assert.equal((await visits()).length, 2);
  await assert.rejects(changeAppointment(rep.token, { ...plan, request_id: randomUUID() }), {
    code: "CR003",
  });
  assert.equal((await event()).history.filter((h) => h.kind === "visits_closed").length, 1);
  await asStaff(owner.token, async (tx) => {
    await tx.query("update crm_events set stage='quote_sent',revision=revision+1,updated_by=$2 where id=$1", [
      event_id,
      a.id,
    ]);
    await tx.query("select crm_private.add_follow_up($1,$2,$3,$4)", [
      event_id,
      initial.contacts[0].id,
      initial.follow_ups[0],
      a.id,
    ]);
  });
  assert.deepEqual(await plans(), []);
  assert.deepEqual(await summary(), { completed: 2, scheduled: false });
  await changeAppointment(owner.token, { ...plan, request_id: randomUUID() });
  assert.deepEqual(await summary(), { completed: 2, scheduled: true });
  const hold = await prepare(owner, await event(), 0);
  await bookingLinks(owner.token,hold.command);
  const held = await event();
  assert.equal(held.stage, "pre_confirmed");
  assert.deepEqual(await summary(), { completed: 2, scheduled: true });
  await bookingStatus(owner,(await list(owner,held)).links[0].id,"Confirmed");
  assert((await refresh(owner,event_id)).fully_confirmed);
  assert.deepEqual(await summary(), { completed: 2, scheduled: false });
  assert.deepEqual(await plans(), []);
  assert.deepEqual(await today(b), []);
  assert.equal((await event()).history.filter((h) => h.kind === "visits_closed").length, 2);
  assert.deepEqual((await listTimeline(owner.client, a.id)).find((row) => row.id === event_id)?.visit, {
    completed: 2,
    scheduled: false,
  });
  // Exercise the sent-quote stage independently of the first event's closure race.
  const eventId = other.event_id;
  const quoted = async () => (await getEvent(owner.client, eventId))!;
  const { revision, versionId } = await saveQuote(owner.token, {
    eventId, revision: (await quoted()).revision, request_id: randomUUID(), previous_version_id: null,
    title: "Reception", amount_paise: 32500000, notes: null,
  });
  const preview = await recordSentQuote(owner.token, { mode: "preview", eventId, versionId, revision });
  assert(preview.kind === "preview");
  await recordSentQuote(owner.token, {
    mode: "confirm",
    versionId,
    eventId,
    revision,
    request_id: randomUUID(),
    fingerprint: preview.fingerprint,
  });
  const sent = await quoted();
  assert.equal(sent.history.at(-1)?.kind, "quote_sent");
  assert.equal(sent.functions[0].choices?.stay_requested, "yes");
  const appointment = await changeAppointment(owner.token, {
    ...plan,
    event_id: eventId,
    request_id: randomUUID(),
  });
  const target = { event_id: eventId, appointment_id: appointment.appointment_id };
  await changeAppointment(rep.token, { ...edit, ...target, request_id: randomUUID() });
  await changeAppointment(rep.token, { ...done, ...target, request_id: randomUUID() });
  const visited = await quoted();
  assert.equal(visited.stage, "quote_sent");
  assert.deepEqual(visited.functions, sent.functions);
  assert.deepEqual(visited.follow_ups, sent.follow_ups);
  assert.deepEqual(visited.history.slice(0, sent.history.length), sent.history);
  assert.deepEqual(
    visited.history.slice(sent.history.length).map((h) => h.kind),
    ["visit_scheduled", "visit_rescheduled", "visit_completed"],
  );
  const projected = (await listTimeline(owner.client, a.id)).find((row) => row.id === eventId);
  assert.deepEqual(projected?.visit, { completed: 1, scheduled: false });
  assert.equal(projected?.quoteCount, 1);

  // Deleting a plan removes it from open reads but keeps it for receipts and history.
  const doomed = await changeAppointment(rep.token, { ...plan, event_id: eventId, request_id: randomUUID() });
  const scheduled = await quoted();
  assert.deepEqual(
    (await readAppointments(rep.client, eventId)).map((p) => p.id),
    [doomed.appointment_id],
  );
  const removal = {
    operation: "delete",
    event_id: eventId,
    request_id: randomUUID(),
    appointment_id: doomed.appointment_id,
    version: 1,
    note: null,
  };
  await assert.rejects(changeAppointment(rep.token, { ...removal, scheduled_at: plan.scheduled_at }), {
    code: "invalid_input",
  });
  assert.deepEqual(await changeAppointment(rep.token, removal), {
    appointment_id: doomed.appointment_id,
    replayed: false,
  });
  assert.deepEqual(await changeAppointment(rep.token, removal), {
    appointment_id: doomed.appointment_id,
    replayed: true,
  });
  await assert.rejects(changeAppointment(rep.token, { ...removal, request_id: randomUUID(), version: 2 }), {
    code: "CR003",
  });
  assert.deepEqual(await readAppointments(rep.client, eventId), []);
  assert.deepEqual((await loadVisitIndicators(owner.client, [eventId])).get(eventId), {
    completed: 1,
    scheduled: false,
  });
  const deleted = await quoted();
  assert.equal(deleted.stage, "quote_sent");
  assert.equal(deleted.revision, scheduled.revision + 1);
  assert.equal(deleted.history.length, scheduled.history.length + 1);
  const removed = deleted.history.at(-1)!;
  assert.equal(removed.kind, "visit_plan_deleted");
  assert.equal(removed.actor_staff_id, b.id);
  assert.equal((removed.details as { appointment_id: string }).appointment_id, doomed.appointment_id);
  console.log(
    "Appointment access, India owner day, edit and completion races, deletion, replay, rollback and closure passed",
  );
}
