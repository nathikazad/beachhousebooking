import { getEventWithHistory as getEvent } from "./crm-record";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent } from "../src/utils/lib/crm/events.server";
import { listToday } from "../src/utils/lib/crm/today";
import { changeFollowUp } from "../src/utils/lib/crm/followUps.server";
import type { login, race } from "./crm-integration";

type Account = Awaited<ReturnType<typeof login>>;
export async function testFollowUps(
  db: Client,
  raceWrites: typeof race,
  a: Account,
  b: Account,
  outsider: Account,
  input: CreateEvent,
) {
  assert(a.staff && b.staff);
  const bride = a.staff.id,
    planner = b.staff.id;
  const { event_id } = await createEvent(a.token, {
    ...input,
    request_id: randomUUID(),
    contacts: [input.contacts[0], { ...input.contacts[1], relationship: "Planner" }],
    follow_ups: [{ ...input.follow_ups[0], due_at: "2026-12-18T00:00+05:30" }],
  });
  const reload = async () => {
    const value = await getEvent(b.client, event_id);
    assert(value);
    return value;
  };
  const initial = await reload();
  const call = initial.follow_ups[0];
  const start = new Date("2026-12-17T18:30Z");
  const mine = async (user: Account, now = start) =>
    (await listToday(user.client, user.staff?.id ?? bride, now)).filter((row) => row.event_id === event_id);
  await assert.rejects(mine(outsider), { code: "42501" });
  assert.deepEqual(await mine(a, new Date(+start - 1)), []);
  assert.equal((await mine(a))[0].recipient.person.full_name, "Demo Bride");
  const item = {
    assignee_staff_id: planner,
    recipient_contact_id: initial.contacts[1].id,
    due_at: "2026-12-18T14:00+05:30",
    action: "send_quote",
    note: "Planner copy",
  };
  const add = { event_id, operation: "add", item, request_id: randomUUID(), revision: 1 };
  await assert.rejects(changeFollowUp(outsider.token, add), { code: "42501" });
  const sql = "select crm_private.change_follow_up($1) as result";
  const args = [JSON.stringify(add)];
  assert.deepEqual(await raceWrites(a.staff.auth_user_id, sql, args, args), [2, 2]);
  assert.deepEqual(await changeFollowUp(a.token, add), { revision: 2 });
  await assert.rejects(changeFollowUp(a.token, { ...add, item: { ...item, note: "Changed" } }), {
    code: "CR002",
  });
  const afterAdd = await reload();
  assert.equal(afterAdd.follow_ups.length, 2);
  const quote = afterAdd.follow_ups[1];
  assert.deepEqual(
    (await mine(a)).map((r) => r.id),
    [call.id],
  );
  const [recipient] = await mine(b);
  assert.equal(recipient.id, quote.id);
  assert.equal(recipient.event.revision, afterAdd.revision);
  assert.equal(recipient.recipient.person.full_name, initial.contacts[1].person.full_name);
  assert.equal(recipient.event.functions[0].name, "Haldi");
  const edit = {
    ...add,
    request_id: randomUUID(),
    revision: recipient.event.revision,
    operation: "edit",
    work_id: quote.id,
    item: { ...item, assignee_staff_id: bride, due_at: "2026-12-18T15:00+05:30" },
  };
  await assert.rejects(
    changeFollowUp(a.token, { ...edit, item: { ...item, assignee_staff_id: randomUUID() } }),
    { code: "CR004" },
  );
  const foreign = await createEvent(a.token, { ...input, request_id: randomUUID() });
  const other = await getEvent(a.client, foreign.event_id);
  assert(other);
  await assert.rejects(
    changeFollowUp(a.token, { ...edit, item: { ...item, recipient_contact_id: other.contacts[0].id } }),
    { code: "23503" },
  );
  assert.deepEqual(await reload(), afterAdd);
  const finish = {
    event_id,
    revision: 2,
    operation: "complete",
    work_id: quote.id,
    item: null,
    request_id: randomUUID(),
  };
  assert.deepEqual(
    await raceWrites(b.staff.auth_user_id, sql, [JSON.stringify(edit)], [JSON.stringify(finish)]),
    [3, "CR003"],
  );
  assert.deepEqual(await mine(b), []);
  assert.deepEqual(
    (await mine(a)).map((r) => r.id),
    [call.id, quote.id],
  );
  const moved = await reload();
  assert.deepEqual(moved.follow_ups[0], call);
  const change = moved.history.at(-1)!;
  assert.equal(change.actor_staff_id, planner);
  assert.equal(change.kind, "follow_up_rescheduled");
  assert(Number.isFinite(Date.parse(change.occurred_at)));
  const details = change.details as {
    before: Omit<typeof quote, "assignee">;
    after: Omit<typeof quote, "assignee">;
  };
  const { assignee: previousRep, ...before } = quote;
  const { assignee: currentRep, ...after } = moved.follow_ups[1];
  assert.equal(previousRep.display_name, b.staff.display_name);
  assert.equal(currentRep.display_name, a.staff.display_name);
  assert.deepEqual(details.before, before);
  assert.deepEqual(details.after, after);
  const complete = { ...finish, work_id: call.id, revision: 3 };
  await changeFollowUp(b.token, complete);
  const finished = await reload();
  assert.deepEqual(finished.follow_ups[1], moved.follow_ups[1]);
  assert.equal(finished.follow_ups[0].completed_by, planner);
  assert.equal(finished.follow_ups[0].closed_by_event, false);
  assert(finished.follow_ups[0].completed_at);
  await assert.rejects(changeFollowUp(a.token, { ...finish, revision: 4 }), { code: "CR001" });
  const replace = { ...finish, revision: 4, item: { ...item, due_at: "2026-12-19T00:00+05:30" } };
  await changeFollowUp(a.token, replace);
  assert.deepEqual(await changeFollowUp(a.token, replace), { revision: 5 });
  assert.deepEqual(await changeFollowUp(b.token, edit), { revision: 3 });
  assert.deepEqual(await mine(a), []);
  assert.deepEqual(await mine(b), []);
  const tomorrow = new Date(+start + 86400000);
  assert.equal((await mine(b, tomorrow)).length, 1);
  // Stage transitions belong to other features. Exercise their SQL contract.
  await assert.rejects(db.query("update crm_events set stage='lost' where id=$1", [event_id]), {
    code: "42501",
  });
  assert.equal((await mine(b, tomorrow)).length, 1);
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: a.staff.auth_user_id }),
    ]);
    await db.query("update crm_events set stage='lost',updated_by=$2,revision=revision+1 where id=$1", [
      event_id,
      bride,
    ]);
    await db.query("commit");
    assert.deepEqual(await mine(b, tomorrow), []);
    const closed = await reload();
    assert.equal(closed.follow_ups.length, 3);
    assert.deepEqual(closed.follow_ups[0], finished.follow_ups[0]);
    assert.equal(closed.follow_ups[2].closed_by_event, true);
    assert.equal(closed.follow_ups[2].completed_by, bride);
    assert.equal(closed.history.at(-1)?.kind, "follow_ups_closed");
    await assert.rejects(changeFollowUp(a.token, { ...add, request_id: randomUUID(), revision: 6 }), {
      code: "CR003",
    });
    await assert.rejects(db.query("update crm_events set stage='quote_sent' where id=$1", [event_id]), {
      code: "CR001",
    });
    await db.query("begin");
    await db.query("update crm_events set stage='quote_sent',revision=revision+1 where id=$1", [event_id]);
    await db.query("select crm_private.add_follow_up($1,$2,$3,$4)", [
      event_id,
      item.recipient_contact_id,
      item,
      bride,
    ]);
    await db.query("commit");
    const reopened = await mine(b, tomorrow);
    assert.equal(reopened.length, 1);
    assert.notEqual(reopened[0].id, closed.follow_ups[2].id);
    const work_id = reopened[0].id;
    let revision = reopened[0].event.revision;
    const amend = (replacement: typeof item) =>
      changeFollowUp(a.token, {
        ...edit,
        work_id,
        revision,
        item: replacement,
        request_id: randomUUID(),
      });
    assert.deepEqual(await amend(item), { revision });
    const reassigned = { ...item, assignee_staff_id: bride };
    assert.deepEqual(await amend(reassigned), { revision: ++revision });
    assert.deepEqual(await amend({ ...reassigned, note: "Revised" }), { revision: ++revision });
    const amended = await reload();
    assert.deepEqual(
      amended.history.slice(-2).map((row) => row.kind),
      ["follow_up_assigned", "follow_up_edited"],
    );
    assert.deepEqual(await mine(b, tomorrow), []);
    assert.equal((await mine(a, tomorrow))[0].id, work_id);

    await db.query("begin");
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: b.staff.auth_user_id }),
    ]);
    await db.query("update crm_events set stage='converted',updated_by=$2,revision=revision+1 where id=$1", [
      event_id,
      planner,
    ]);
    await db.query("commit");
    assert.deepEqual(await mine(a, tomorrow), []);
    const converted = await reload();
    assert.equal(converted.history.at(-1)?.actor_staff_id, planner);
    assert.equal(converted.follow_ups.find((row) => row.id === work_id)?.completed_by, planner);
    assert.equal(converted.follow_ups.find((row) => row.id === work_id)?.closed_by_event, true);
  } catch (error) {
    await db.query("rollback");
    throw error;
  }

  // Contend on distinct tasks as two different staff. The event revision
  // serializes even sibling changes, so the losing draft must be reconciled.
  for (const operation of ["edit", "complete"]) {
    const saved = await createEvent(a.token, { ...input, request_id: randomUUID() });
    const record = await getEvent(a.client, saved.event_id);
    assert(record);
    const [first, second] = record.follow_ups;
    const one = {
      ...finish,
      request_id: randomUUID(),
      event_id: record.id,
      revision: record.revision,
      work_id: first.id,
    };
    const two = {
      ...one,
      request_id: randomUUID(),
      operation,
      work_id: second.id,
      item: operation === "edit" ? { ...item, recipient_contact_id: second.recipient_contact_id } : null,
    };
    assert.deepEqual(
      await raceWrites(
        a.staff.auth_user_id,
        sql,
        [JSON.stringify(one)],
        [JSON.stringify(two)],
        sql,
        undefined,
        b.staff.auth_user_id,
      ),
      [2, "CR003"],
    );
    const result = await getEvent(b.client, record.id);
    assert(result);
    assert.equal(result.follow_ups[0].completed_by, bride);
    assert.deepEqual(
      result.follow_ups.filter((task) => !task.completed_at),
      [second],
    );
  }
  const busy = await createEvent(a.token, {
    ...input,
    request_id: randomUUID(),
    follow_ups: Array.from({ length: 501 }, () => input.follow_ups[0]),
  });
  const tasks = (await listToday(a.client, bride, start)).filter((task) => task.event_id === busy.event_id);
  assert.equal(new Set(tasks.map((task) => task.id)).size, 501);
  console.log(
    "Today paging, reassignment, replay, two-rep races, replacement, both closures and reopening passed",
  );
}

// Use the real matching-aware intake result, including its shared recipient.
// A planner quote and a call remain independent after the first Today action.
export async function verifyIntakeFollowUps(owner: Account, rep: Account, eventId: string) {
  assert(owner.staff && rep.staff);
  const at = new Date("2026-12-19T00:05:00+05:30");
  const before = await getEvent(rep.client, eventId);
  assert(before);
  const [quote, call] = before.follow_ups;
  const rows = await listToday(rep.client, rep.staff.id, at);
  const assigned = rows.filter((row) => row.event_id === eventId);
  assert.deepEqual(assigned.map((row) => row.id), [quote.id]);
  assert.equal(assigned[0].recipient.person.full_name, "Sample Caller");
  assert.equal(assigned[0].event.revision, before.revision);
  await changeFollowUp(rep.token, {
    event_id: eventId,
    revision: assigned[0].event.revision,
    request_id: randomUUID(),
    work_id: assigned[0].id,
    operation: "complete",
    item: null,
  });
  const after = await getEvent(owner.client, eventId);
  assert(after);
  assert.equal(after.follow_ups[0].completed_by, rep.staff.id);
  assert.deepEqual(after.follow_ups[1], call);
  const remaining = (await listToday(owner.client, owner.staff.id, new Date("2026-12-20T00:00:00+05:30")))
    .filter((row) => row.event_id === eventId);
  assert.deepEqual(remaining.map((row) => row.id), [call.id]);
  assert.equal(remaining[0].event.revision, after.revision);
  console.log("Matching-aware intake to Today and saved next steps passed");
}
