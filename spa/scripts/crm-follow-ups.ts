import { getEventWithHistory as getEvent } from "./crm-record";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent } from "./crm-legacy-fixture";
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
  const { event_id } = await createEvent(a.token, {
    ...input,
    request_id: randomUUID(),
    follow_ups: undefined,
  });
  const reload = async () => {
    const event = await getEvent(b.client, event_id);
    assert(event);
    return event;
  };
  const item = { task: "Call about lunch", due_at: "2099-12-18T00:00:00+05:30" };
  // Seed a pre-upgrade receipt independently of the current parser. Fresh
  // structured requests fail, while an identical old retry returns its revision.
  const old = {
    event_id,
    revision: 1,
    operation: "add",
    request_id: randomUUID(),
    item: {
      due_at: "2020-01-01T10:10+05:30",
      action: "call",
      note: "Old task",
      recipient_contact_id: (await reload()).contacts[0].id,
      assignee_staff_id: a.staff.id,
    },
  };
  await db.query(
    `insert into crm_private.follow_up_receipts(event_id,actor_id,request_id,fingerprint,revision)
     values($1,$2,$3,sha256(convert_to($4::jsonb::text,'UTF8')),2)`,
    [event_id, a.staff.id, old.request_id, JSON.stringify(old)],
  );
  assert.deepEqual(await changeFollowUp(a.token, old), { revision: 2 });
  await assert.rejects(changeFollowUp(a.token, { ...old, request_id: randomUUID() }), { code: "22023" });
  await assert.rejects(changeFollowUp(a.token, { ...old, item: { ...old.item, note: "Changed" } }), {
    code: "CR002",
  });
  const at = new Date(item.due_at);
  const mine = async (rep: Account, date = at) =>
    (await listToday(rep.client, rep.staff?.id ?? a.staff!.id, date)).filter(
      (row) => row.event_id === event_id,
    );
  const add = { event_id, revision: 1, operation: "add", request_id: randomUUID(), item };
  assert.deepEqual((await reload()).follow_ups, []);
  await assert.rejects(mine(outsider), { code: "42501" });
  await assert.rejects(changeFollowUp(outsider.token, add), { code: "42501" });
  await assert.rejects(changeFollowUp(a.token, { ...add, item: { ...item, due_at: "2001-01-01T00:00Z" } }), {
    code: "22023",
  });
  assert.throws(
    () => changeFollowUp(a.token, { ...add, item: { ...item, assignee_staff_id: b.staff!.id } }),
    {
      code: "invalid_input",
    },
  );
  const write = (cmd: unknown) => changeFollowUp(b.token, cmd);
  assert.deepEqual(await Promise.all([write(add), write(add)]), [{ revision: 2 }, { revision: 2 }]);
  await assert.rejects(write({ ...add, item: { ...item, task: "Changed" } }), { code: "CR002" });
  const first = await reload();
  assert.equal(first.follow_ups.length, 1);
  const task = first.follow_ups[0];
  assert.equal(task.task, item.task);
  assert.equal(task.assignee_staff_id, b.staff.id);
  assert.equal(task.recipient_contact_id, null);
  assert.equal(task.action, null);
  assert.equal(first.owner_staff_id, a.staff.id);
  assert.deepEqual(await mine(a), []);
  assert.deepEqual(await mine(b, new Date(+at - 1)), []);
  assert.equal((await mine(b))[0].id, task.id);
  const target = { event_id, work_id: task.id, item: null };
  const edit = {
    ...target,
    operation: "edit",
    request_id: randomUUID(),
    revision: 2,
    item: { ...item, task: "Check menu" },
  };
  const remove = { ...target, operation: "delete", request_id: randomUUID(), revision: 3 };
  const sql = "select crm_private.change_follow_up($1) as result";
  assert.deepEqual(
    await raceWrites(
      a.staff.auth_user_id,
      sql,
      [JSON.stringify(edit)],
      [JSON.stringify({ ...remove, revision: 2 })],
      sql,
      undefined,
      b.staff.auth_user_id,
    ),
    [3, "CR003"],
  );
  const edited = (await reload()).follow_ups[0];
  assert.equal(edited.task, "Check menu");
  assert.equal(edited.assignee_staff_id, b.staff.id);
  assert.deepEqual(await write(remove), { revision: 4 });
  assert.deepEqual((await reload()).follow_ups, []);
  assert.deepEqual(await mine(b), []);
  const undo = { ...target, operation: "restore", request_id: randomUUID(), revision: 4 };
  await assert.rejects(changeFollowUp(a.token, undo), { code: "CR003" });
  assert.deepEqual(await write(undo), { revision: 5 });
  assert.deepEqual(await write(remove), { revision: 4 });
  assert.deepEqual(await write(undo), { revision: 5 });
  assert.deepEqual((await reload()).follow_ups, [edited]);
  const complete = { ...target, operation: "complete", request_id: randomUUID(), revision: 5 };
  assert.deepEqual(await write(complete), { revision: 6 });
  assert.deepEqual(await write(complete), { revision: 6 });
  await assert.rejects(write({ ...complete, request_id: randomUUID(), revision: 6 }), { code: "CR003" });
  assert.equal((await mine(b, new Date()))[0].id, task.id);
  assert((await mine(b, new Date()))[0].completed_at);
  assert.deepEqual(await mine(b), []);
  const final = await reload();
  assert.deepEqual(
    final.history.map((h) => h.kind),
    [
      "created",
      "follow_up_added",
      "follow_up_edited",
      "follow_up_deleted",
      "follow_up_restored",
      "follow_up_completed",
    ],
  );
  assert.equal(final.follow_ups[0].completed_by, b.staff.id);
  assert.deepEqual(await write(add), { revision: 2 });
  const another = { ...add, request_id: randomUUID(), revision: 6 };
  await write(another);
  const sibling = (await reload()).follow_ups.find((f) => !f.completed_at)!;
  await write({ ...remove, revision: 7, work_id: sibling.id, request_id: randomUUID() });
  await db.query("update crm_follow_ups set deleted_at=now()-interval '2 minutes' where id=$1", [sibling.id]);
  await assert.rejects(write({ ...undo, revision: 8, work_id: sibling.id, request_id: randomUUID() }), {
    code: "CR003",
  });
  assert.equal((await reload()).follow_ups.length, 1);
  const busy = await createEvent(a.token, {
    ...input,
    request_id: randomUUID(),
    follow_ups: Array.from({ length: 501 }, () => input.follow_ups![0]),
  });
  const tasks = (await listToday(a.client, a.staff.id, at)).filter((row) => row.event_id === busy.event_id);
  assert.equal(new Set(tasks.map((task) => task.id)).size, 501);
  console.log(
    "Reminder lifecycle, clocks, concurrent retries, preserved assignment, deletion, Undo, history and Today paging passed",
  );
}

export async function verifyIntakeFollowUps(owner: Account, rep: Account, event_id: string) {
  assert(owner.staff && rep.staff);
  const before = await getEvent(rep.client, event_id);
  assert(before && !before.follow_ups.length);
  const add = {
    event_id,
    operation: "add",
    revision: before.revision,
    request_id: randomUUID(),
    item: { task: "Send quote", due_at: "2099-12-18T10:15+05:30" },
  };
  const first = await changeFollowUp(rep.token, add);
  assert.deepEqual(await changeFollowUp(rep.token, add), first);
  const after = await getEvent(owner.client, event_id);
  assert(after && after.follow_ups.length === 1);
  assert.equal(after.follow_ups[0].assignee_staff_id, rep.staff.id);
  assert.equal(after.owner_staff_id, owner.staff.id);
}
