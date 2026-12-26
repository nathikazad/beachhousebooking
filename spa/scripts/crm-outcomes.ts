import { changeAppointment } from "../src/utils/lib/crm/appointments.server";
import { listOwnerAppointments, readAppointments } from "../src/utils/lib/crm/appointments";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent, seedLegacyQuote, plainQuote } from "./crm-legacy-fixture";
import { saveQuote } from "../src/utils/lib/crm/quotes.server";
import { markEventLost } from "../src/utils/lib/crm/outcomes.server";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { getEventWithHistory as getEvent } from "./crm-record";
import type { FixtureSession } from "./crm-integration";

export async function testOutcomes(
  db: Client,
  input: CreateEvent,
  owner: FixtureSession,
  rep: FixtureSession,
  outsider: FixtureSession,
) {
  assert(rep.staff && owner.staff);
  const create = async () =>
    (await createEvent(owner.token, { ...input, request_id: randomUUID() })).event_id;
  const read = async (id: string) => {
    const event = await getEvent(owner.client, id);
    assert(event);
    return event;
  };
  const send = async (eventId: string, revision: number) => {
    const versionId = (await read(eventId)).quotes[0].id;
    const preview = await recordSentQuote(owner.token, { mode: "preview", eventId, versionId, revision });
    assert(preview.kind === "preview");
    const sent = await recordSentQuote(owner.token, {
      mode: "confirm",
      versionId,
      eventId,
      revision,
      request_id: randomUUID(),
      fingerprint: preview.fingerprint,
    });
    assert(sent.kind === "saved");
    return sent.id;
  };

  const scheduled_at = "2099-02-18T09:00:00+05:30";
  const schedule = (event_id: string) =>
    changeAppointment(rep.token, { operation: "schedule", event_id, request_id: randomUUID(), scheduled_at });
  const today = async () =>
    (await listOwnerAppointments(owner.client, input.owner_staff_id, new Date(scheduled_at))).map(
      (row) => row.event_id,
    );
  const early = await create();
  await schedule(early);
  const untouched = await read(early);
  const id = await create();
  await seedLegacyQuote(owner.token, id, plainQuote(0));
  // Two-digit revisions catch lexicographic sorting. Never infer the offer from current pricing.
  let previous = "";
  for (let i = 1; i <= 8; i++) previous = await send(id, i);
  const latest = await send(id, 9);
  await saveQuote(owner.token, {
    eventId: id,
    revision: 10,
    request_id: randomUUID(),
    previous_version_id: null,
    title: "Alternative",
    amount_paise: 1234500,
    notes: null,
  });
  await schedule(id);
  const before = await read(id);
  assert.deepEqual(before.quotes.map((item) => item.amount_paise), [0, 1234500]);
  const revision = before.revision;
  assert((await today()).includes(id));
  assert.deepEqual(before.sentPrice, { id: latest, amount_paise: 0, gst: null });
  const decline = {
    event_id: id,
    revision,
    request_id: randomUUID(),
    quote_id: latest,
    decision: "declined",
    reason: "Other",
    note: "  Plans changed  ",
  };
  const act = (command: unknown) => markEventLost(rep.token, command);
  await assert.rejects(markEventLost(outsider.token, decline), { code: "42501" });
  await assert.rejects(act({ ...decline, revision: 10 }), { code: "CR003" });
  await assert.rejects(act({ ...decline, quote_id: null }), { code: "CR003" });
  await assert.rejects(act({ ...decline, quote_id: previous }), { code: "CR003" });
  await assert.rejects(act({ ...decline, note: "  " }), { code: "invalid_input" });

  // Reject only the final insert after the stage triggers have run.
  await db.query(`alter table crm_event_history add constraint reject_test_loss
    check (kind <> 'quote_declined' or event_id <> '${id}') not valid`);
  try {
    await assert.rejects(act(decline), { code: "23514" });
  } finally {
    await db.query("alter table crm_event_history drop constraint reject_test_loss");
  }
  assert.deepEqual(await read(id), before);
  assert.equal((await readAppointments(rep.client, id)).length, 1);
  const results = await Promise.all([act(decline), act(decline)]);
  assert.equal(results[0].id, results[1].id);
  assert.equal(results.filter((r) => r.replayed).length, 1);
  await assert.rejects(act({ ...decline, note: "Different" }), { code: "CR002" });
  const saved = await read(id);
  assert.equal(saved.stage, "lost");
  assert.equal(saved.history.filter((h) => h.kind === "visits_closed").length, 1);
  assert.deepEqual(await readAppointments(rep.client, id), []);
  const remaining = await today();
  assert(!remaining.includes(id) && remaining.includes(early));
  assert.equal(saved.revision, revision + 1);
  assert.equal(saved.owner_staff_id, owner.staff.id);
  assert.equal(saved.updated_by, rep.staff.id);
  assert.deepEqual(saved.contacts, before.contacts);
  assert.deepEqual(saved.history.slice(0, before.history.length), before.history);
  assert(saved.follow_ups.length === 2 && saved.follow_ups.every((f) => f.closed_by_event && f.completed_at));
  assert.equal(saved.history.filter((h) => h.kind === "follow_ups_closed").length, 1);
  const decisions = saved.history.filter((h) => h.kind === "quote_declined");
  assert.equal(decisions.length, 1);
  const [row] = decisions;
  assert.equal(row.actor_staff_id, rep.staff.id);
  assert.deepEqual(row.details, {
    decision: "declined",
    reason: "Other",
    note: "Plans changed",
    quote_id: latest,
    amount_paise: 0,
    gst: null,
    source: "crm",
    stage: "lost",
    previous_stage: "quote_sent",
    owner_staff_id: owner.staff.id,
    revision: revision + 1,
    request_id: decline.request_id,
  });
  assert.deepEqual(saved.loss, {
    id: row.id,
    previous_stage: "quote_sent",
    owner_staff_id: owner.staff.id,
    kind: row.kind,
    reason: "Other",
    note: "Plans changed",
    actor: { display_name: rep.staff.display_name },
    occurred_at: row.occurred_at,
    amount_paise: 0,
    gst: null,
  });
  await assert.rejects(db.query("delete from crm_event_history where id=$1", [row.id]), { code: "23514" });
  assert.deepEqual(await read(early), untouched);
  const prequote = {
    ...decline,
    event_id: early,
    revision: untouched.revision,
    request_id: randomUUID(),
    quote_id: null,
    reason: "Date unavailable",
    note: null,
  };
  const race = await Promise.allSettled([
    act(prequote),
    markEventLost(owner.token, { ...prequote, request_id: randomUUID() }),
  ]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert(race.some((r) => r.status === "rejected" && r.reason.code === "CR003"));
  const closed = await read(early);
  assert.equal(closed.loss?.kind, "inquiry_declined");
  assert.equal(closed.loss.amount_paise, null);
  assert(!closed.history.some((h) => h.kind.startsWith("quote_")));
  assert.equal(closed.history.filter((h) => h.kind === "inquiry_declined").length, 1);

  await assert.rejects(act({ ...prequote, revision: closed.revision, request_id: randomUUID() }), {
    code: "CR003",
  });
  assert.deepEqual(await read(early), closed);
  const quiet = await create();
  await seedLegacyQuote(owner.token, quiet, plainQuote(0));
  const sent = await send(quiet, 1);
  await act({
    event_id: quiet,
    revision: 2,
    quote_id: sent,
    request_id: randomUUID(),
    decision: "no_response",
    reason: null,
  });
  const unanswered = await read(quiet);
  assert.equal(unanswered.loss?.kind, "no_response");
  assert.equal(unanswered.loss.amount_paise, 0);
  assert(!unanswered.history.some((h) => h.kind === "quote_declined"));
  for (const [event, kind] of [
    [early, "inquiry_declined"],
    [quiet, "no_response"],
  ]) {
    await assert.rejects(
      db.query("delete from crm_event_history where event_id=$1 and kind=$2", [event, kind]),
      { code: "23514" },
    );
  }
  const silent = await create();
  await act({
    ...prequote,
    event_id: silent,
    revision: 1,
    request_id: randomUUID(),
    decision: "no_response",
    reason: null,
  });
  const unansweredInquiry = await read(silent);
  assert.equal(unansweredInquiry.loss?.kind, "no_response");
  assert.equal(unansweredInquiry.loss.amount_paise, null);
  assert.equal(
    (unansweredInquiry.history.find((h) => h.kind === "no_response")?.details as { quote_id: string | null })
      .quote_id,
    null,
  );

  const terms = { ...plainQuote(32500001), gst: "extra_18" as const };
  const { event_id: priced } = await createEvent(owner.token, {
    ...input,
    request_id: randomUUID(),
  });
  await seedLegacyQuote(owner.token, priced, terms);
  const offer = await send(priced, 1);
  const quoted = await read(priced);
  assert.deepEqual(quoted.sentPrice, { id: offer, amount_paise: terms.amount_paise, gst: terms.gst });
  await act({
    ...decline,
    event_id: priced,
    revision: 2,
    request_id: randomUUID(),
    quote_id: offer,
    reason: "Price too high",
    note: null,
  });
  const final = await read(priced);
  assert.equal(final.loss?.amount_paise, terms.amount_paise);
  assert.equal(final.loss.gst, terms.gst);
  assert.deepEqual(final.quotes, quoted.quotes);
  assert.deepEqual(final.previous_quotes, quoted.previous_quotes);

  const rows = await listTimeline(rep.client, rep.staff.id);
  assert.equal(rows.find((row) => row.id === id)?.quoteCount, 2);
  const label = (eventId: string) => rows.find((r) => r.id === eventId)?.lossReason;
  assert.equal(label(id), "Other");
  assert.equal(label(early), "Date unavailable");
  assert.equal(label(quiet), "No response");
  assert.equal(label(silent), "No response");
  assert.equal(label(priced), "Price too high");
  assert(!JSON.stringify(rows).includes("Plans changed"));
  console.log(
    "Loss decisions, actual sent quote, scoped closure, access, rollback, replay and contention passed",
  );
}
