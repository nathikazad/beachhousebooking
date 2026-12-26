import { functionChoices } from "../src/utils/lib/crm/functionChoices";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent, seedLegacyQuote, plainQuote, type Quote } from "./crm-legacy-fixture";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { saveQuote } from "../src/utils/lib/crm/quotes.server";
import { offerSnapshot } from "../src/utils/lib/crm/quotes";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { getEventWithHistory as getEvent } from "./crm-record";

type Rep = { token: string; client: Parameters<typeof getEvent>[0] };

export async function testSentQuotes(db: Client, input: CreateEvent, owner: Rep, rep: Rep, outsider: Rep) {
  const create = async (fields: Partial<CreateEvent>, legacy?: Quote) => {
    const { event_id } = await createEvent(owner.token, { ...input, request_id: randomUUID(), ...fields });
    if (legacy) await seedLegacyQuote(owner.token, event_id, legacy);
    return event_id;
  };
  const empty = await create({});
  const target = { mode: "preview", eventId: empty, versionId: randomUUID(), revision: 1 };
  await assert.rejects(recordSentQuote(outsider.token, target), { code: "42501" });
  assert.deepEqual(await recordSentQuote(rep.token, target), { kind: "missing" });
  await assert.rejects(
    recordSentQuote(rep.token, {
      ...target,
      mode: "confirm",
      request_id: randomUUID(),
      fingerprint: "a".repeat(64),
    }),
    { code: "CR003" },
  );
  assert.equal((await getEvent(owner.client, empty))?.stage, "new_inquiry");

  const preview = async (eventId: string, revision: number, who = rep) => {
    const versionId = (await getEvent(who.client, eventId))?.quotes[0].id;
    assert(versionId);
    const review = await recordSentQuote(who.token, { mode: "preview", eventId, versionId, revision });
    assert(review.kind === "preview");
    return {
      mode: "confirm",
      eventId,
      versionId,
      revision,
      request_id: randomUUID(),
      fingerprint: review.fingerprint,
    };
  };
  const act = (command: unknown) => recordSentQuote(rep.token, command);
  const plain = await create({}, plainQuote(0));
  await act(await preview(plain, 1));
  const zero = await getEvent(owner.client, plain);
  assert(zero?.quotes[0]);
  assert.deepEqual(
    (zero.history.at(-1)?.details as { snapshot: unknown }).snapshot,
    offerSnapshot({ ...plainQuote(0), id: zero.quotes[0].id }),
  );

  const first = {
    ...plainQuote(32500001),
    gst: "extra_18" as const,
    inclusions: "Valet",
    deposit_paise: 2500000,
    revision_note: "Private correction",
  };
  const eventId = await create(
    {
      budget_paise: 123456,
      functions: [
        {
          name: "Reception",
          choices: { ...functionChoices(), stay_requested: "yes" },
        },
        { name: "Welcome" },
      ],
      notes: "Private notes",
    },
    first,
  );
  const read = async () => {
    const event = await getEvent(owner.client, eventId);
    assert(event);
    return event;
  };
  const initial = await read();
  const originalId = initial.quotes[0].id;
  const shown = await recordSentQuote(rep.token, {
    mode: "preview",
    eventId,
    versionId: originalId,
    revision: initial.revision,
  });
  assert.equal(shown.kind, "preview");
  assert.doesNotMatch(JSON.stringify(shown), /Staff only|Private/);
  assert.deepEqual(
    shown.terms.map((term) => term.label),
    ["Tax", "Includes", "Refundable deposit"],
  );
  const confirm = await preview(eventId, initial.revision);
  await assert.rejects(recordSentQuote(owner.token, confirm), { code: "CR003" });
  // Knowing the event, actor and exact terms cannot replace a signed preview.
  const unsigned = createHash("sha256")
    .update(
      JSON.stringify([
        eventId,
        initial.owner_staff_id,
        initial.revision,
        offerSnapshot({ ...first, id: originalId }),
      ]),
    )
    .digest("hex");
  await assert.rejects(recordSentQuote(owner.token, { ...confirm, fingerprint: unsigned }), {
    code: "CR003",
  });
  const recover = { ...target, eventId, versionId: originalId, retry_id: confirm.request_id.toUpperCase() };
  assert.equal((await act(recover)).kind, "preview");
  // Force only this event's history insert to fail after its stage update.
  await db.query(`alter table crm_event_history add constraint reject_test_send
    check (kind <> 'quote_sent' or event_id <> '${eventId}'::uuid) not valid`);
  try {
    await assert.rejects(act(confirm), { code: "23514" });
  } finally {
    await db.query("alter table crm_event_history drop constraint reject_test_send");
  }
  assert.deepEqual(await read(), initial);
  const [a, b] = await Promise.all([act(confirm), act(confirm)]);
  assert(a.kind === "saved" && b.kind === "saved" && a.id === b.id && a.replayed !== b.replayed);
  const saved = await read();
  assert.equal(saved.stage, "quote_sent");
  assert.equal(saved.revision, initial.revision + 1);
  const row = (await listTimeline(owner.client, initial.owner_staff_id)).find((e) => e.id === eventId);
  assert.equal(row?.stage, "quote_sent");
  assert.equal(row.quoteCount, 1);
  assert.equal(saved.owner_staff_id, initial.owner_staff_id);
  assert.deepEqual(saved.follow_ups, initial.follow_ups);
  assert.equal(saved.history.length, initial.history.length + 1);
  const entry = saved.history.at(-1)!;
  assert.equal(entry.id, a.id);
  assert.equal(entry.kind, "quote_sent");
  assert.equal(entry.actor_staff_id, saved.updated_by);
  assert.notEqual(entry.actor_staff_id, initial.owner_staff_id);
  assert(Number.isFinite(Date.parse(entry.occurred_at)));
  assert.deepEqual(entry.details, {
    quote_id: entry.id,
    amount_paise: first.amount_paise,
    snapshot: offerSnapshot({ ...first, id: originalId }),
    previous_stage: "new_inquiry",
    source: "crm",
    stage: "quote_sent",
    revision: saved.revision,
    terms: "Tax · 18% GST extra\nIncludes · Valet\nRefundable deposit · ₹25,000",
    fingerprint: confirm.fingerprint,
    request_id: confirm.request_id,
  });
  for (const sql of [
    "update crm_event_history set details='{}' where id=$1",
    "delete from crm_event_history where id=$1",
  ])
    await assert.rejects(db.query(sql, [entry.id]), { code: "23514" });
  await assert.rejects(act({ ...confirm, revision: saved.revision }), { code: "CR002" });
  await assert.rejects(act({ ...confirm, fingerprint: unsigned }), { code: "CR002" });
  const receipt = { kind: "saved", id: entry.id, replayed: true };
  assert.deepEqual(await act({ ...confirm, request_id: recover.retry_id }), receipt);
  assert.deepEqual(await act(recover), receipt);
  await assert.rejects(recordSentQuote(owner.token, recover), { code: "CR003" });
  await assert.rejects(
    db.query(
      "insert into crm_event_history(event_id,actor_staff_id,kind,details) select event_id,actor_staff_id,kind,details from crm_event_history where id=$1",
      [entry.id],
    ),
    { code: "23505" },
  );
  assert.equal(
    (
      await db.query(
        "select has_function_privilege('authenticated','crm_private.protect_sent_quote()','execute') as allowed",
      )
    ).rows[0].allowed,
    false,
  );
  const stale = await preview(eventId, saved.revision);
  const edit = async (revision: number, amount_paise: number) =>
    (
      await saveQuote(owner.token, {
        eventId,
        revision,
        request_id: randomUUID(),
        previous_version_id: (await read()).quotes[0].id,
        title: "Valet included",
        notes: "Private quote notes",
        amount_paise,
      })
    ).revision;
  const samePrice = await edit(saved.revision, first.amount_paise);
  // The older deployment still reads the legacy pointer, even at the
  // current revision. A rejected history insert must roll back its update.
  await assert.rejects(asStaff(rep.token, async (tx) => {
    await tx.query("update crm_events set revision=revision+1 where id=$1 and revision=$2", [eventId, samePrice]);
    await tx.query(
      `insert into crm_event_history(event_id,actor_staff_id,kind,details)
       select event_id,actor_staff_id,kind,details || jsonb_build_object('request_id',gen_random_uuid())
       from crm_event_history where id=$1`, [entry.id],
    );
  }), { code: "CR003" });
  const unsent = await read();
  assert.equal(unsent.revision, samePrice);
  assert.deepEqual(
    unsent.history.filter((entry) => entry.kind === "quote_sent"),
    [entry],
  );
  assert.deepEqual(unsent.sentPrice, saved.sentPrice);
  assert.equal(unsent.stage, saved.stage);
  await assert.rejects(act(stale), { code: "CR003" });
  await assert.rejects(act({ ...stale, revision: samePrice }), { code: "CR003" });
  const commands = await Promise.all([preview(eventId, samePrice), preview(eventId, samePrice, owner)]);
  const race = await Promise.allSettled([act(commands[0]), recordSentQuote(owner.token, commands[1])]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert(race.some((r) => r.status === "rejected" && r.reason.code === "CR003"));
  const version = (await read()).quotes[0].id;
  assert(version && version !== originalId);
  const changed = await edit(samePrice + 1, 35000000);
  await act(await preview(eventId, changed));
  assert.deepEqual(await act(confirm), { kind: "saved", id: entry.id, replayed: true });
  const final = await read();
  const sends = final.history.filter((h) => h.kind === "quote_sent");
  assert.equal(sends.length, 3);
  assert.equal(final.quotes.length, 1);
  assert.equal(final.previous_quotes.length, 2);
  assert.deepEqual(final.previous_quotes[1], initial.quotes[0]);
  assert.equal(final.budget_paise, initial.budget_paise);
  assert.equal(
    (await listTimeline(owner.client, initial.owner_staff_id)).find((e) => e.id === eventId)?.quoteCount,
    1,
  );
  assert.deepEqual(final.functions, initial.functions);
  assert.deepEqual(sends[0], entry);
  assert.deepEqual(
    (sends[1].details as { snapshot: unknown }).snapshot,
    offerSnapshot({ ...first, id: version, title: "Valet included" }),
  );
  assert.doesNotMatch(JSON.stringify(sends), /Private/);
  assert.equal((sends[2].details as { amount_paise: number }).amount_paise, 35000000);
  assert.deepEqual(final.follow_ups, initial.follow_ups);
  await asStaff(owner.token, (tx) =>
    tx.query(
      "update crm_events set stage='lost',updated_by=public.crm_current_staff_id(),revision=revision+1 where id=$1",
      [eventId],
    ),
  );
  await assert.rejects(
    act({ ...target, eventId, versionId: final.quotes[0].id, revision: final.revision + 1 }),
    { code: "CR003" },
  );
  assert.deepEqual(await act(confirm), { kind: "saved", id: entry.id, replayed: true });
  assert.equal((await read()).stage, "lost");
  console.log("Quote previews, conflicts, immutable sends, retries and competing reps passed");
}
