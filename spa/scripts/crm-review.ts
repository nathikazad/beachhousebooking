import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { changeOwner, createEvent } from "../src/utils/lib/crm/events.server";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { changeFollowUp } from "../src/utils/lib/crm/followUps.server";
import { listOwnerAppointments } from "../src/utils/lib/crm/appointments";
import { changeAppointment } from "../src/utils/lib/crm/appointments.server";
import { listToday } from "../src/utils/lib/crm/today";
import { readProgress } from "../src/utils/lib/crm/progress";
import { presentActivity } from "../src/utils/lib/crm/activity";
import { getEventWithHistory } from "./crm-record";
import type { FixtureSession, Race } from "./crm-integration";

export async function verifyReview(
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
  input: CreateEvent,
  race: Race,
) {
  assert(a.staff && b.staff);
  const { event_id } = await createEvent(a.token, { ...input, request_id: randomUUID() });
  const reload = async () => {
    const event = await getEventWithHistory(a.client, event_id);
    assert(event);
    return event;
  };
  const initial = await reload();
  const [call, sibling] = initial.follow_ups;
  const transfer = { event_id, revision: 1, owner_staff_id: b.staff.id, request_id: randomUUID() };
  await assert.rejects(changeOwner(outsider.token, transfer), { code: "42501" });
  await assert.rejects(changeOwner(b.token, { ...transfer, owner_staff_id: randomUUID() }), {
    code: "CR004",
  });
  assert.deepEqual(await reload(), initial);
  const edit = {
    event_id,
    operation: "edit",
    revision: 1,
    request_id: randomUUID(),
    work_id: call.id,
    item: {
      action: "visit",
      note: "Confirm headcount",
      recipient_contact_id: initial.contacts[1].id,
      assignee_staff_id: b.staff.id,
      due_at: "2026-12-18T10:30+05:30",
    },
  };
  const ownerSql = "select crm_private.change_owner($1,$2,$3,$4) as result";
  const taskSql = "select crm_private.change_follow_up($1) as result";
  assert.deepEqual(
    await race(
      b.staff.auth_user_id,
      ownerSql,
      [event_id, 1, b.staff.id, transfer.request_id],
      [JSON.stringify(edit)],
      taskSql,
      undefined,
      a.staff.auth_user_id,
    ),
    [2, "CR003"],
  );
  const owned = await reload();
  assert.equal(owned.owner_staff_id, b.staff.id);
  assert.equal(owned.updated_by, b.staff.id);
  assert.deepEqual(owned.contacts, initial.contacts);
  assert.deepEqual(owned.follow_ups, initial.follow_ups);
  assert.deepEqual(owned.history.at(-1)?.details, {
    previous_owner_staff_id: a.staff.id,
    owner_staff_id: b.staff.id,
    revision: 2,
  });
  const winner = { ...edit, revision: 2, request_id: randomUUID() };
  const loser = {
    ...winner,
    request_id: randomUUID(),
    item: { ...winner.item, assignee_staff_id: a.staff.id },
  };
  assert.deepEqual(
    await race(
      a.staff.auth_user_id,
      taskSql,
      [JSON.stringify(winner)],
      [JSON.stringify(loser)],
      taskSql,
      undefined,
      b.staff.auth_user_id,
    ),
    [3, "CR003"],
  );
  assert.deepEqual(await changeFollowUp(a.token, winner), { revision: 3 });
  assert.deepEqual(await changeOwner(b.token, transfer), { revision: 2 });
  await assert.rejects(changeOwner(b.token, { ...transfer, owner_staff_id: a.staff.id }), { code: "CR002" });
  const moved = await reload();
  assert.equal(moved.revision, 3);
  assert.equal(moved.owner_staff_id, b.staff.id);
  assert.deepEqual(moved.contacts, initial.contacts);
  assert.deepEqual(moved.follow_ups[1], sibling);
  assert.equal(moved.follow_ups[0].id, call.id);
  assert.equal(moved.follow_ups[0].recipient_contact_id, initial.contacts[1].id);
  assert.equal(moved.history.length, initial.history.length + 2);
  const due = async (user: FixtureSession) =>
    (await listToday(user.client, user.staff!.id, new Date("2026-12-18T12:00+05:30"))).filter(
      (row) => row.event_id === event_id,
    );
  assert.deepEqual(await due(a), []);
  assert.deepEqual(
    (await due(b)).map((row) => row.id),
    [call.id],
  );
  const { history, names } = await readProgress(b.client, event_id, b.staff.id);
  const activity = presentActivity(moved, history, names).slice(-2);
  assert.deepEqual(
    activity.map((row) => row.actor),
    [names.get(b.staff.id), names.get(a.staff.id)],
  );
  for (const row of activity) {
    assert(Number.isFinite(Date.parse(row.at)));
    assert(row.content.type === "change" && row.content.description.includes(names.get(b.staff.id)!));
  }
  const taskChange = activity[1].content;
  assert(
    taskChange.type === "change" &&
      taskChange.description.includes("Previously assigned to " + names.get(a.staff.id)),
  );
  assert.deepEqual(
    await race(
      a.staff.auth_user_id,
      ownerSql,
      [event_id, 3, a.staff.id, randomUUID()],
      [event_id, 3, b.staff.id, randomUUID()],
      ownerSql,
      undefined,
      b.staff.auth_user_id,
    ),
    [4, "CR003"],
  );
  assert.equal((await reload()).owner_staff_id, a.staff.id);
  assert.deepEqual(await due(a), []);
  assert.deepEqual(
    (await due(b)).map((row) => row.id),
    [call.id],
  );
  const recent = await readProgress(a.client, event_id, a.staff.id, undefined, "recent");
  assert("revision" in recent && recent.revision === 4);
  assert.deepEqual(recent.history, (await reload()).history.slice(-3));

  // An owner transfer invalidates the old confirmation but never changes a sent offer.
  const quote = await createEvent(a.token, { ...input, estimate_paise: 32500000, request_id: randomUUID() });
  const preview = async (revision: number) => {
    const target = { eventId: quote.event_id, revision };
    const shown = await recordSentQuote(b.token, { ...target, mode: "preview" });
    assert(shown.kind === "preview");
    return { ...target, mode: "confirm", request_id: randomUUID(), fingerprint: shown.fingerprint };
  };
  const stale = await preview(1);
  await changeOwner(b.token, { ...transfer, event_id: quote.event_id, request_id: randomUUID() });
  await assert.rejects(recordSentQuote(b.token, stale), { code: "CR003" });
  await recordSentQuote(b.token, await preview(2));
  const sent = await getEventWithHistory(a.client, quote.event_id);
  assert(sent && sent.stage === "quote_sent");
  const offer = sent.history.find((row) => row.kind === "quote_sent");
  assert(offer);
  await changeOwner(b.token, {
    event_id: quote.event_id,
    revision: sent.revision,
    owner_staff_id: a.staff.id,
    request_id: randomUUID(),
  });
  const transferred = await getEventWithHistory(a.client, quote.event_id);
  assert.deepEqual(
    transferred?.history.find((row) => row.kind === "quote_sent"),
    offer,
  );
  assert.deepEqual(transferred?.follow_ups, sent.follow_ups);
  await verifyVisitTransfer(a, b, input);
  console.log(
    "Owner and task races, receipts, history, quotes and both Today lists with a scheduled visit passed",
  );
}

async function verifyVisitTransfer(a: FixtureSession, b: FixtureSession, input: CreateEvent) {
  assert(a.staff && b.staff);
  const { event_id } = await createEvent(a.token, {
    ...input,
    request_id: randomUUID(),
    follow_ups: input.follow_ups.map((item, index) => ({
      ...item,
      due_at: index ? "2099-01-01T12:30:00+05:30" : "2099-01-01T10:30:00+05:30",
    })),
  });
  const visit = await changeAppointment(b.token, {
    operation: "schedule",
    event_id,
    request_id: randomUUID(),
    scheduled_at: "2099-01-01T11:30:00+05:30",
    note: "Meet at gate",
  });
  const before = await getEventWithHistory(a.client, event_id);
  assert(before);
  const [first, second] = before.follow_ups;
  assert.notEqual(first.recipient_contact_id, second.recipient_contact_id);
  const now = new Date("2099-01-01T00:05:00+05:30");
  async function checkToday(user: FixtureSession, reminder: string, ownsVisit: boolean) {
    const visits = await listOwnerAppointments(user.client, user.staff!.id, now);
    const reminders = await listToday(user.client, user.staff!.id, now);
    const forEvent = (rows: { event_id: string; id: string }[]) =>
      rows.filter((row) => row.event_id === event_id).map((row) => row.id);
    assert.deepEqual(forEvent(visits), ownsVisit ? [visit.appointment_id] : []);
    assert.deepEqual(forEvent(reminders), [reminder]);
  }
  await checkToday(a, first.id, true);
  await checkToday(b, second.id, false);
  const command = {
    event_id,
    revision: before.revision,
    owner_staff_id: b.staff.id,
    request_id: randomUUID(),
  };
  const saved = await changeOwner(b.token, command);
  assert.deepEqual(await changeOwner(b.token, command), saved);
  await checkToday(a, first.id, false);
  await checkToday(b, second.id, true);
  const after = await getEventWithHistory(b.client, event_id);
  assert(after);
  assert.deepEqual(after.contacts, before.contacts);
  assert.deepEqual(after.follow_ups, before.follow_ups);
  assert.equal(after.history.length, before.history.length + 1);
  assert.equal(after.history.at(-1)?.kind, "owner_changed");
  assert.equal(after.history.at(-1)?.actor_staff_id, b.staff.id);
}

// Use an otherwise unassigned fixture so the only reason to reject revocation
// is the event transferred by the competing transaction.
export async function verifyOwnerDeactivation(
  a: FixtureSession,
  target: string,
  input: CreateEvent,
  race: Race,
) {
  assert(a.staff);
  const { event_id } = await createEvent(a.token, { ...input, request_id: randomUUID() });
  const result = await race(
    a.staff.auth_user_id,
    "select crm_private.change_owner($1,$2,$3,$4) as result",
    [event_id, 1, target, randomUUID()],
    [target],
    "update crm_staff set active=false where id=$1 returning active as result",
  );
  assert.deepEqual(result, [2, "23514"]);
  await changeOwner(a.token, {
    event_id,
    revision: 2,
    owner_staff_id: a.staff.id,
    request_id: randomUUID(),
  });
}
