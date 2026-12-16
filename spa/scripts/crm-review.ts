import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { changeOwner, createEvent } from "../src/utils/lib/crm/events.server";
import { changeFollowUp } from "../src/utils/lib/crm/followUps.server";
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
  console.log(
    "Owner and selected task races, receipts, editor history, contacts and both Today lists passed",
  );
}
