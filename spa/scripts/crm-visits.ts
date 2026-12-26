import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { presentActivity } from "../src/utils/lib/crm/activity";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { functionChoices } from "../src/utils/lib/crm/functionChoices";
import { createEvent } from "./crm-legacy-fixture";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { getEventWithHistory as getEvent } from "./crm-record";
import { getCurrentStaff } from "../src/utils/lib/crm/reads";
import { readCurrentOffer, saveQuote } from "../src/utils/lib/crm/quotes.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { logVisit, removeVisit } from "../src/utils/lib/crm/visits.server";
import { loadVisitIndicators, readVisits } from "../src/utils/lib/crm/visits";

type Account = { token: string; client: SupabaseClient };
type Race = (subject: string, sql: string, first: unknown[], second: unknown[]) => Promise<unknown[]>;

export async function verifyVisits(
  db: Client,
  owner: Account,
  rep: Account,
  outsider: Account,
  anonymous: SupabaseClient,
  input: CreateEvent,
  race: Race,
) {
  const staff = await getCurrentStaff(rep.client);
  assert(staff);
  const { event_id } = await createEvent(owner.token, {
    ...input,
    request_id: randomUUID(),
    functions: [
      { ...input.functions[0], choices: { ...functionChoices(), venues: ["Annex"], dj: "yes" } },
      ...input.functions.slice(1),
    ],
    contacts: [{ key: "v", is_primary: true, full_name: "Visit fixture", phone: "9876543291" }],
    follow_ups: [{ ...input.follow_ups![0], recipient_key: "v", action: "visit" }],
  });
  const createdEvent = await getEvent(owner.client, event_id);
  assert(createdEvent);
  const offer = {
    eventId: event_id, revision: createdEvent.revision, request_id: randomUUID(), previous_version_id: null,
    title: "Reception", amount_paise: 25000000, notes: null,
  };
  const firstPrice = await saveQuote(owner.token, offer);
  const corrected = await saveQuote(owner.token, {
    ...offer, request_id: randomUUID(), revision: firstPrice.revision, previous_version_id: firstPrice.versionId,
    title: "Reception with DJ", notes: "Staff only",
  });
  const initial = await getEvent(owner.client, event_id);
  assert(initial);
  assert.equal(initial.previous_quotes.length, 1);
  const currentOffer = () => asStaff(rep.token, (tx) => readCurrentOffer(tx, event_id, corrected.versionId));
  const selected = await currentOffer();
  assert.equal(selected?.title, "Reception with DJ");
  assert(!JSON.stringify(selected).includes("Staff only"));
  const summary = async () => (await loadVisitIndicators(owner.client, [event_id])).get(event_id);
  assert.deepEqual(await summary(), { completed: 0, scheduled: false });
  const command = {
    event_id,
    request_id: randomUUID(),
    visited_at: "2025-01-02T00:05:00+05:30",
    note: " Walkthrough ",
  };
  await assert.rejects(logVisit(outsider.token, command), { code: "42501" });
  await assert.rejects(logVisit(rep.token, { ...command, visited_at: "2999-01-01T00:00Z" }), {
    code: "invalid_input",
  });
  const first = await logVisit(rep.token, command);
  assert.equal(first.number, 1);
  assert.deepEqual(await logVisit(rep.token, command), { ...first, replayed: true });
  await assert.rejects(logVisit(rep.token, { ...command, note: "Edited" }), { code: "CR002" });
  const second = await logVisit(owner.token, {
    ...command,
    request_id: randomUUID(),
    visited_at: "2025-01-01T17:30Z",
    note: " ",
  });
  const visits = await readVisits(owner.client, event_id);
  assert.deepEqual(
    visits.map((v) => [v.id, v.number, v.note]),
    [
      [first.visit_id, 1, "Walkthrough"],
      [second.visit_id, 2, null],
    ],
  );
  assert.equal(visits[0].recorder.display_name, staff.display_name);
  assert.deepEqual(await summary(), { completed: 2, scheduled: false });
  const timeline = await listTimeline(rep.client, staff.id);
  assert.deepEqual(timeline.find((row) => row.id === event_id)?.visit, { completed: 2, scheduled: false });
  const event = await getEvent(rep.client, event_id);
  assert(event);
  assert.equal(event.revision, initial.revision + 2);
  assert.equal(event.stage, initial.stage);
  assert.deepEqual(event.contacts, initial.contacts);
  assert.deepEqual(event.functions, initial.functions);
  assert.deepEqual(event.functions[0].choices?.venues, ["Annex"]);
  assert.equal(event.functions[0].choices?.dj, "yes");
  assert.deepEqual(event.follow_ups, initial.follow_ups);
  const history = event.history.filter((h) => h.kind === "visit_logged");
  assert.equal(history.length, 2);
  assert.equal(history[0].actor_staff_id, staff.id);
  assert.equal(history[0].occurred_at, visits[0].recorded_at);
  assert.deepEqual(history[0].details, {
    visit_id: first.visit_id,
    number: 1,
    visited_at: visits[0].visited_at,
    note: "Walkthrough",
  });
  const [activity] = presentActivity(event, history, new Map([[staff.id, staff.display_name]]));
  assert.equal(activity.actor, staff.display_name);
  assert.deepEqual(activity.content, {
    type: "change",
    title: "Site visit 1",
    description: staff.display_name + " logged a visit. · 2 Jan 2025, 12:05 am · Walkthrough",
    visit: true,
  });
  assert.deepEqual(await readVisits(outsider.client, event_id), []);
  assert.equal((await loadVisitIndicators(outsider.client, [event_id])).size, 0);
  await assert.rejects(readVisits(anonymous, event_id), { code: "42501" });
  for (const client of [owner.client, outsider.client, anonymous]) {
    const write = await client.from("crm_visits").delete().eq("event_id", event_id);
    assert.equal(write.error?.code, "42501");
  }

  const sql = "select crm_private.record_visit($1,$2,$3,$4) as result";
  const args = () => [event_id, randomUUID(), command.visited_at, null];
  const same = args();
  const [created, replayed] = await race(staff.auth_user_id, sql, same, same);
  assert.deepEqual(replayed, { ...(created as object), replayed: true });
  const distinct = await race(staff.auth_user_id, sql, args(), args());
  assert.deepEqual(
    distinct.map((row) => (row as { number: number }).number),
    [4, 5],
  );
  assert.deepEqual(
    (await readVisits(owner.client, event_id)).map((visit) => visit.number),
    [5, 4, 3, 1, 2],
  );
  // Force a failure after the visit and revision writes inside a disposable transaction.
  await db.query("begin");
  try {
    await db.query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({ sub: staff.auth_user_id }),
    ]);
    await db.query("savepoint future");
    await assert.rejects(db.query(sql, [event_id, randomUUID(), "2999-01-01T00:00Z", null]), {
      code: "23514",
    });
    await db.query("rollback to future");
    await db.query("savepoint long_note");
    await assert.rejects(db.query(sql, [event_id, randomUUID(), command.visited_at, "x".repeat(2001)]), {
      code: "23514",
    });
    await db.query("rollback to long_note");
    await db.query(
      "alter table crm_event_history add constraint fail_visit check (kind <> 'visit_logged') not valid",
    );
    await db.query("savepoint failed_write");
    await assert.rejects(db.query(sql, args()), { code: "23514", constraint: "fail_visit" });
    await db.query("rollback to failed_write");
    assert.equal(
      (await db.query("select count(*)::int n from crm_visits where event_id=$1", [event_id])).rows[0].n,
      5,
    );
  } finally {
    await db.query("rollback");
  }
  const final = await getEvent(owner.client, event_id);
  assert.equal(final?.revision, initial.revision + 5);
  assert.deepEqual(final?.previous_quotes, initial.previous_quotes);
  assert.deepEqual(final?.quotes, initial.quotes);
  assert.deepEqual(await currentOffer(), selected);
  assert.equal(final?.history.filter((h) => h.kind === "visit_logged").length, 5);
  assert.deepEqual(await summary(), { completed: 5, scheduled: false });

  // Deleting a visit logged by mistake hides it everywhere but never frees its number.
  const [latest] = await readVisits(owner.client, event_id);
  assert.equal(latest.number, 5);
  const removal = { event_id, request_id: randomUUID(), visit_id: latest.id };
  await assert.rejects(removeVisit(rep.token, { ...removal, number: 5 }), { code: "invalid_input" });
  assert.deepEqual(await removeVisit(rep.token, removal), { visit_id: latest.id, replayed: false });
  assert.deepEqual(await removeVisit(rep.token, removal), { visit_id: latest.id, replayed: true });
  await assert.rejects(removeVisit(rep.token, { ...removal, request_id: randomUUID() }), { code: "CR003" });
  await assert.rejects(removeVisit(owner.token, removal), { code: "CR003" });
  assert.deepEqual(
    (await readVisits(owner.client, event_id)).map((visit) => visit.number),
    [4, 3, 1, 2],
  );
  assert.deepEqual(await summary(), { completed: 4, scheduled: false });
  assert.deepEqual((await listTimeline(rep.client, staff.id)).find((row) => row.id === event_id)?.visit, {
    completed: 4,
    scheduled: false,
  });
  const kept = await db.query("select number, deleted_by from crm_visits where id=$1", [latest.id]);
  assert.deepEqual(kept.rows, [{ number: 5, deleted_by: staff.id }]);
  const deleted = await getEvent(owner.client, event_id);
  assert(deleted && final);
  assert.equal(deleted.revision, final.revision + 1);
  const entry = deleted.history.at(-1)!;
  assert.equal(entry.kind, "visit_deleted");
  assert.equal(entry.actor_staff_id, staff.id);
  assert.deepEqual(entry.details, {
    visit_id: latest.id,
    number: 5,
    visited_at: latest.visited_at,
    revision: deleted.revision,
  });
  assert.deepEqual(presentActivity(deleted, [entry], new Map([[staff.id, staff.display_name]]))[0].content, {
    type: "change",
    title: "Site visit 5 deleted",
    description: staff.display_name + " · 2 Jan 2025, 12:05 am",
    visit: true,
  });
  const next = await logVisit(rep.token, { ...command, request_id: randomUUID(), note: null });
  assert.equal(next.number, 6);
  assert.deepEqual(
    (await readVisits(owner.client, event_id)).map((visit) => visit.number),
    [6, 4, 3, 1, 2],
  );
  assert.deepEqual(await summary(), { completed: 5, scheduled: false });
  console.log(
    "Visit history, access, cross-owner logging, retries, concurrent returns, rollback and deletion passed",
  );
}
