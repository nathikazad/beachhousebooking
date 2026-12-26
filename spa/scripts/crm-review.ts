import { saveQuote } from "../src/utils/lib/crm/quotes.server";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { bookingLinks } from "../src/utils/lib/crm/bookingLinks.server";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent } from "./crm-legacy-fixture";
import { changeOwner } from "../src/utils/lib/crm/events.server";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { changeFollowUp } from "../src/utils/lib/crm/followUps.server";
import { listOwnerAppointments, readAppointments } from "../src/utils/lib/crm/appointments";
import { changeAppointment } from "../src/utils/lib/crm/appointments.server";
import { markEventLost } from "../src/utils/lib/crm/outcomes.server";
import { listToday } from "../src/utils/lib/crm/today";
import { readProgress } from "../src/utils/lib/crm/progress";
import { presentActivity } from "../src/utils/lib/crm/activity";
import { getEventWithHistory } from "./crm-record";
import { bookingSnapshot, bookingStatus, prepare, refresh, slots } from "./crm-reservation-fixtures";
import type { FixtureSession, Race } from "./crm-integration";

export async function verifyReview(
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
  input: CreateEvent,
  race: Race,
  db: Client,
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
    item:{task:"Confirm headcount",due_at:"2099-12-18T10:30+05:30"},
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
    item: { ...winner.item, task:"Another task" },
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
  assert.deepEqual(moved.follow_ups.find(f=>f.id===sibling.id), sibling);
  const edited=moved.follow_ups.find(f=>f.id===call.id)!;
  assert.equal(edited.recipient_contact_id,call.recipient_contact_id);
  assert.equal(edited.assignee_staff_id,a.staff.id);
  assert.equal(moved.history.length, initial.history.length + 2);
  const due = async (user:FixtureSession) => (await listToday(user.client,user.staff!.id,new Date("2099-12-18T12:00+05:30"))).filter(row=>row.event_id===event_id);
  assert.deepEqual((await due(a)).map(row=>row.id),[call.id]);
  assert.deepEqual((await due(b)).map(row=>row.id),[sibling.id]);
  const { history, names } = await readProgress(b.client, event_id, b.staff.id);
  const activity = presentActivity(moved, history, names).slice(-2);
  assert.deepEqual(
    activity.map((row) => row.actor),
    [names.get(b.staff.id), names.get(a.staff.id)],
  );
  for (const row of activity) {
    assert(Number.isFinite(Date.parse(row.at)));
    assert(row.content.type === "change");
  }
  const taskChange = activity[1].content;
  assert(taskChange.type==="change" && taskChange.description.includes("Confirm headcount"));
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
  assert.deepEqual((await due(a)).map(row=>row.id),[call.id]);
  assert.deepEqual(
    (await due(b)).map((row) => row.id),
    [sibling.id],
  );
  const recent = await readProgress(a.client, event_id, a.staff.id, undefined, "recent");
  assert("revision" in recent && recent.revision === 4);
  assert.deepEqual(recent.history, (await reload()).history.slice(-3));

  // An owner transfer invalidates the old confirmation but never changes a sent offer.
  const quote = await createEvent(a.token, { ...input, request_id: randomUUID() });
  const { revision: quotedRevision, versionId } = await saveQuote(a.token, {
    eventId: quote.event_id, revision: 1, request_id: randomUUID(), previous_version_id: null,
    title: "Wedding", amount_paise: 32500000, notes: null,
  });
  const preview = async (revision: number) => {
    const target = { eventId: quote.event_id, versionId, revision };
    const shown = await recordSentQuote(b.token, { ...target, mode: "preview" });
    assert(shown.kind === "preview");
    return { ...target, mode: "confirm", request_id: randomUUID(), fingerprint: shown.fingerprint };
  };
  const stale = await preview(quotedRevision);
  await changeOwner(b.token, { ...transfer, event_id: quote.event_id, revision: quotedRevision, request_id: randomUUID() });
  await assert.rejects(recordSentQuote(b.token, stale), { code: "CR003" });
  await recordSentQuote(b.token, await preview(quotedRevision + 1));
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
  await verifyOwnerChangeAfterLoss(a, b, input);
  await verifyOwnerChangeWithBookings(a, b, input, db);
  console.log(
    "Owner and task races, receipts, history, quotes and both Today lists with a scheduled visit passed",
  );
}

async function verifyOwnerChangeWithBookings(
  a: FixtureSession,
  b: FixtureSession,
  input: CreateEvent,
  db: Client,
) {
  assert(a.staff && b.staff);
  const functions = slots("2032-04-10", "2032-04-12");
  const { event_id } = await createEvent(a.token, { ...input, functions, request_id: randomUUID() });
  const read = async () => {
    const event = await getEventWithHistory(b.client, event_id);
    assert(event);
    return event;
  };
  const initial = await read();
  const [reception, wedding] = initial.functions.map((fn) => fn.id);
  assert.deepEqual(
    initial.follow_ups.map((item) => [item.assignee_staff_id, item.recipient_contact_id, item.completed_at]),
    [
      [a.staff.id, initial.contacts[0].id, null],
      [b.staff.id, initial.contacts[1].id, null],
    ],
  );
  const list = async (revision: number) => {
    const result = await bookingLinks(b.token, { event_id, revision, action: "list" });
    assert("links" in result);
    return result;
  };
  const ids: string[] = [];
  const reservations = () => bookingSnapshot(db, ids);
  const first = await prepare(b, initial, 0);
  await bookingLinks(b.token, first.command);
  let partial = await read();
  ids.push((await list(partial.revision)).links[0].id);
  await bookingStatus(b, ids[0], "Confirmed");
  const original = await reservations();
  assert.equal(partial.stage, "pre_confirmed");
  partial = await refresh(b,event_id);
  assert.equal(partial.stage, "confirmed");
  assert.equal(partial.owner_staff_id, a.staff.id);
  const mapping = await list(partial.revision);
  assert.deepEqual(mapping.covered, [reception]);
  assert.deepEqual(
    mapping.links.map((row) => [row.id, row.functions, row.verified_status, row.booking?.status]),
    [[ids[0], [reception], "preconfirmed", "confirmed"]],
  );
  await changeOwner(b.token, {
    event_id,
    revision: partial.revision,
    owner_staff_id: b.staff.id,
    request_id: randomUUID(),
  });
  const moved = await read();
  assert.equal(moved.revision, partial.revision + 1);
  assert.equal(moved.owner_staff_id, b.staff.id);
  assert.equal(moved.stage, "confirmed");
  assert.deepEqual(moved.contacts, initial.contacts);
  assert.deepEqual(moved.follow_ups, initial.follow_ups);
  assert.deepEqual((await list(moved.revision)).links, mapping.links);
  assert.deepEqual(await reservations(), original);

  const last = await prepare(b, moved, 1);
  await bookingLinks(b.token, last.command);
  const mixed = await read();
  assert.equal(mixed.revision, moved.revision + 1);
  assert.equal(mixed.stage, "confirmed");
  assert.equal(mixed.owner_staff_id, b.staff.id);
  assert.deepEqual(mixed.follow_ups, initial.follow_ups);
  assert.deepEqual((await list(mixed.revision)).covered, [reception, wedding]);
  assert.deepEqual(await reservations(), original);

  ids.push((await list(mixed.revision)).links[1].id);
  await bookingStatus(b,ids[1],"Confirmed");
  const full = await refresh(b,event_id);
  assert(full.fully_confirmed);
  assert(full.follow_ups.every((item) => item.closed_by_event && item.completed_at));
  const owner_staff_id = a.staff.id;
  for (const revision of [mixed.revision,full.revision]) {
    await assert.rejects(changeOwner(a.token,{event_id,revision,owner_staff_id,request_id:randomUUID()}),{code:"CR003"});
    assert.deepEqual(await read(),full);
  }
  await bookingStatus(b, ids[1], "Inquiry");
  const reopened = await refresh(b,event_id);
  assert.equal(reopened.stage,"confirmed");
  assert.equal(reopened.fully_confirmed,false);
  assert.deepEqual((await list(reopened.revision)).covered, [reception]);
  await changeOwner(a.token,{event_id,revision:reopened.revision,owner_staff_id,request_id:randomUUID()});
  assert.deepEqual((await read()).follow_ups,full.follow_ups);
}

async function verifyVisitTransfer(a: FixtureSession, b: FixtureSession, input: CreateEvent) {
  assert(a.staff && b.staff);
  const { event_id } = await createEvent(a.token, {
    ...input,
    request_id: randomUUID(),
    follow_ups: input.follow_ups!.map((item, index) => ({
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

async function verifyOwnerChangeAfterLoss(a: FixtureSession, b: FixtureSession, input: CreateEvent) {
  assert(a.staff && b.staff);
  const { event_id } = await createEvent(a.token, {
    ...input,
    request_id: randomUUID(),
    follow_ups: input.follow_ups!.map((item, index) => ({
      ...item,
      due_at: index ? "2099-03-10T12:00:00+05:30" : "2099-03-10T10:00:00+05:30",
    })),
  });
  const visit = await changeAppointment(a.token, {
    operation: "schedule",
    event_id,
    request_id: randomUUID(),
    scheduled_at: "2099-03-10T11:00:00+05:30",
  });
  const today = async (user: FixtureSession) => {
    assert(user.staff);
    const now = new Date("2099-03-10T09:00:00+05:30");
    const ids = (rows: { event_id: string; id: string }[]) =>
      rows.filter((row) => row.event_id === event_id).map((row) => row.id);
    return {
      visits: ids(await listOwnerAppointments(user.client, user.staff.id, now)),
      reminders: ids(await listToday(user.client, user.staff.id, now)),
    };
  };
  const open = await getEventWithHistory(b.client, event_id);
  assert(open);
  assert.equal(open.history.at(-1)?.kind, "visit_scheduled");
  const [first, second] = open.follow_ups;
  assert.deepEqual(await today(a), { visits: [visit.appointment_id], reminders: [first.id] });
  assert.deepEqual(await today(b), { visits: [], reminders: [second.id] });
  const transfer = { event_id, revision: open.revision, owner_staff_id: b.staff.id, request_id: randomUUID() };

  const decision = await markEventLost(a.token, {
    event_id,
    revision: open.revision,
    request_id: randomUUID(),
    quote_id: null,
    decision: "declined",
    reason: "Chose another venue",
  });
  const closed = await getEventWithHistory(a.client, event_id);
  assert(closed);
  assert.equal(closed.stage, "lost");
  assert.equal(closed.revision, open.revision + 1);
  assert.equal(closed.owner_staff_id, a.staff.id);
  assert.equal(closed.loss?.reason, "Chose another venue");
  assert.deepEqual(closed.history.slice(0, open.history.length), open.history);
  const changes = closed.history.slice(open.history.length);
  assert.equal(changes.length, 3);
  assert(changes.every((row) => row.actor_staff_id === a.staff!.id));
  assert.equal(changes.find((row) => row.kind === "inquiry_declined")?.id, decision.id);
  assert.deepEqual(changes.find((row) => row.kind === "visits_closed")?.details, {
    appointment_ids: [visit.appointment_id],
    stage: "lost", source: "crm",
    revision: closed.revision,
  });
  assert.deepEqual(changes.find((row) => row.kind === "follow_ups_closed")?.details, {
    follow_up_ids: [first.id, second.id].sort(),
    stage: "lost", source: "crm",
    revision: closed.revision,
  });
  assert.deepEqual(closed.follow_ups.map((row) => row.id), [first.id, second.id]);
  assert(closed.follow_ups.every((row) => row.closed_by_event && row.completed_at));
  assert.deepEqual(await readAppointments(a.client, event_id), []);

  await assert.rejects(changeOwner(b.token, transfer), { code: "CR003" });
  const refreshed = await getEventWithHistory(b.client, event_id);
  assert(refreshed);
  assert.deepEqual(refreshed, closed);
  // A fresh request at the current revision must still fail because the inquiry is closed.
  await assert.rejects(
    changeOwner(b.token, { ...transfer, revision: refreshed.revision, request_id: randomUUID() }),
    { code: "CR003" },
  );
  for (const user of [a, b]) {
    assert.deepEqual(await getEventWithHistory(user.client, event_id), closed);
    assert.deepEqual(await readAppointments(user.client, event_id), []);
    assert.deepEqual(await today(user), { visits: [], reminders: [] });
  }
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
