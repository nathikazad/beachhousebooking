import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent } from "../src/utils/lib/crm/events.server";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { getEvent } from "../src/utils/lib/crm/reads";
import { listEvents } from "../src/utils/lib/crm/workspace";

type Rep = { token: string; client: Parameters<typeof getEvent>[0] };

export async function testSentQuotes(db: Client, input: CreateEvent, owner: Rep, rep: Rep, outsider: Rep) {
  const { event_id: eventId } = await createEvent(owner.token, { ...input, request_id: randomUUID() });
  const read = async () => {
    const event = await getEvent(owner.client, eventId);
    assert(event);
    return event;
  };
  const initial = await read();
  const preview = { mode: "preview", eventId, revision: initial.revision };
  const first = { amount_paise: 32500001, name: "Reception", gst: "included" };
  let current = first;
  const offer = async () => ({
    snapshot: current,
    amount: current.amount_paise === 0 ? "₹0" : "₹3,25,000.01",
    terms: [
      { label: "Option", value: current.name },
      { label: "GST", value: current.gst },
    ],
  });
  const act = (command: unknown) => recordSentQuote(rep.token, command, offer);
  await assert.rejects(recordSentQuote(outsider.token, preview, offer), { code: "42501" });
  assert.deepEqual(await recordSentQuote(rep.token, preview, async () => null), { kind: "missing" });
  const review = await act(preview);
  assert(review.kind === "preview");
  const confirm = { ...preview, mode: "confirm", request_id: randomUUID(), fingerprint: review.fingerprint };
  await assert.rejects(
    recordSentQuote(rep.token, confirm, async () => null),
    { code: "CR003" },
  );
  current = { ...first, gst: "extra" };
  await assert.rejects(act(confirm), { code: "CR003" });
  current = first;

  // Fail the history insert after the event update on this connection only.
  await assert.rejects(
    recordSentQuote(rep.token, confirm, async () => ({
      ...(await offer()),
      terms: [{ label: "Invalid JSONB text", value: "\u0000" }],
    })),
    { code: "22P05" },
  );
  assert.deepEqual(await read(), initial);
  const [a, b] = await Promise.all([act(confirm), act(confirm)]);
  assert(a.kind === "saved" && b.kind === "saved" && a.id === b.id && a.replayed !== b.replayed);
  const saved = await read();
  assert.equal(saved.stage, "quote_sent");
  assert.equal(saved.revision, initial.revision + 1);
  assert.equal((await listEvents(owner.client)).find((e) => e.id === eventId)?.stage, "quote_sent");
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
    snapshot: first,
    previous_stage: "new_inquiry",
    stage: "quote_sent",
    revision: saved.revision,
    terms: "Option · Reception\nGST · included",
    fingerprint: review.fingerprint,
    request_id: confirm.request_id,
  });
  for (const sql of [
    "update crm_event_history set details='{}' where id=$1",
    "delete from crm_event_history where id=$1",
  ])
    await assert.rejects(db.query(sql, [entry.id]), { code: "23514" });
  await assert.rejects(act({ ...confirm, revision: saved.revision }), { code: "CR002" });
  await assert.rejects(act({ ...confirm, request_id: randomUUID() }), { code: "CR003" });

  current = { ...first, amount_paise: 0 };
  const next = { ...preview, revision: saved.revision };
  const other = await recordSentQuote(owner.token, next, offer);
  const revised = await act(next);
  assert(other.kind === "preview" && revised.kind === "preview");
  const revise = (who: Rep, fingerprint: string) =>
    recordSentQuote(who.token, { ...next, mode: "confirm", request_id: randomUUID(), fingerprint }, offer);
  const race = await Promise.allSettled([revise(rep, revised.fingerprint), revise(owner, other.fingerprint)]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert(race.some((r) => r.status === "rejected" && r.reason.code === "CR003"));
  assert.deepEqual(await act(confirm), { kind: "saved", id: entry.id, replayed: true });
  const final = await read();
  const sends = final.history.filter((h) => h.kind === "quote_sent");
  assert.equal(sends.length, 2);
  assert.deepEqual(sends[0], entry);
  assert.equal((sends[1].details as { amount_paise: number }).amount_paise, 0);
  assert.deepEqual(final.follow_ups, initial.follow_ups);
  await db.query("update crm_events set stage='lost',revision=revision+1 where id=$1", [eventId]);
  await assert.rejects(act({ ...preview, revision: final.revision + 1 }), { code: "CR003" });
  assert.deepEqual(await act(confirm), { kind: "saved", id: entry.id, replayed: true });
  assert.equal((await read()).stage, "lost");
  console.log("Quote previews, conflicts, immutable sends, retries and competing reps passed");
}
