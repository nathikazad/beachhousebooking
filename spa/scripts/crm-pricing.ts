import { plainQuote } from "../src/utils/lib/crm/quotes";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseEvent, type CreateEvent } from "../src/utils/lib/crm/contracts";
import { asStaff, createEvent, editNotes, editPricing } from "../src/utils/lib/crm/events.server";
import { changeFollowUp } from "../src/utils/lib/crm/followUps.server";
import { changeFunction } from "../src/utils/lib/crm/functions.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { presentActivity } from "../src/utils/lib/crm/activity";
import { getEventWithHistory as getEvent } from "./crm-record";
import { checkInquiry, saveInquiry, saveMatchedInquiry } from "../src/utils/lib/crm/matching.server";
import type { CrmRows } from "../src/utils/lib/crm/database.types";

type Session = {
  client: SupabaseClient;
  token: string;
  staff: CrmRows["crm_staff"] | null;
};
type Race = (subject: string, sql: string, first: unknown[], second: unknown[]) => Promise<unknown[]>;

export async function pricingIntegration(a: Session, b: Session, outsider: Session, race: Race) {
  assert(a.staff && b.staff);
  const input: CreateEvent = {
    request_id: randomUUID(),
    owner_staff_id: a.staff.id,
    received_on: "2026-12-17",
    channel: "call",
    contacts: [{ key: "payer", full_name: "Pricing Sample", phone: "9850001001", is_primary: true }],
    functions: [{ name: "Wedding" }, { name: "Reception" }],
    follow_ups: [
      {
        recipient_key: "payer",
        action: "call",
        assignee_staff_id: b.staff.id,
        due_at: "2027-01-01T10:00+05:30",
      },
    ],
    budget_paise: null,
    quote: plainQuote(0),
    next_promise: "  Discuss menu ",
    notes: "Keep original",
  };
  const saved = await createEvent(a.token, input);
  const eventId = saved.event_id;
  const read = () => getEvent(b.client, eventId);
  const first = await read();
  assert(first && first.revision === 1 && first.history.length === 1);
  assert.equal(first.budget_paise, null);
  assert.equal(first.estimate_paise, 0);
  assert.equal(first.next_promise, "Discuss menu");
  assert.equal(await getEvent(outsider.client, eventId), null);
  for (const change of [{ quote: plainQuote(105) }, { next_promise: "Changed" }]) {
    await assert.rejects(createEvent(a.token, { ...input, ...change }), { code: "CR002" });
  }

  const match = await checkInquiry(b.token, input.contacts);
  const decision = {
    snapshot: match.snapshot,
    people: [{ key: "payer", kind: "existing", personId: first.contacts[0].person_id }],
    event: { kind: "update", eventId, revision: first.revision, keep_quote: true },
  };
  const append = parseEvent({
    ...input,
    request_id: randomUUID(),
    budget_paise: 500,
    quote: plainQuote(600),
    notes: "Later",
    next_promise: "Later",
  });
  // Roll back the real matched write, including its receipt and pricing.
  const rollback = new Error("rollback");
  await assert.rejects(
    asStaff(b.token, async (db) => {
      await saveMatchedInquiry(db, append, decision);
      const { rows } = await db.query(
        "select budget_paise,estimate_paise,notes,next_promise from public.crm_events where id=$1",
        [eventId],
      );
      assert.deepEqual(rows[0], {
        budget_paise: "500",
        estimate_paise: "0",
        notes: "Keep original",
        next_promise: "Discuss menu",
      });
      throw rollback;
    }),
    rollback,
  );
  assert.deepEqual(await read(), first);

  const edit = {
    eventId,
    revision: 1,
    budget_paise: 0,
    quote: plainQuote(123456789),
    next_promise: "Confirm timing",
  };
  await assert.rejects(editPricing(outsider.token, edit), { code: "42501" });
  for (const invalid of [-1, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(
      asStaff(b.token, (db) =>
        db.query("select crm_private.save_event_pricing($1,1,$2)", [
          eventId,
          { budget_paise: null, next_promise: null, quote: plainQuote(invalid) },
        ]),
      ),
      { code: "23514" },
    );
  }
  assert.equal(await editPricing(b.token, edit), 2);
  await assert.rejects(editPricing(a.token, edit), { code: "CR003" });
  assert.equal(await editPricing(b.token, { ...edit, revision: 2 }), 2);
  const after = await read();
  assert(after && after.revision === 2 && after.history.length === 2);
  assert.equal(after.budget_paise, 0);
  assert.equal(after.estimate_paise, 123456789);
  const row = (await listTimeline(b.client, b.staff.id)).find((item) => item.id === eventId);
  assert(row && row.estimatePaise === after.estimate_paise);
  assert(!("budget_paise" in row || "next_promise" in row || "notes" in row));
  assert.equal(after.next_promise, "Confirm timing");
  assert.equal(after.notes, "Keep original");
  assert.equal(after.updated_by, b.staff.id);
  assert.equal(after.history[1].actor_staff_id, b.staff.id);
  assert.equal(after.history[1].kind, "quote_edited");
  assert.deepEqual(after.history[1].details, {
    revision: 2,
    current_version_id: after.current_quote_version_id,
    previous_version_id: first.current_quote_version_id,
    previous_estimate_paise: 0,
    amount_paise: 123456789,
    fields: ["budget_paise", "estimate_paise", "next_promise"],
  });
  const [activity] = presentActivity(
    after,
    [after.history[1]],
    new Map([[b.staff.id, b.staff.display_name]]),
  );
  assert.deepEqual(activity.content, {
    type: "change",
    title: "Quote updated",
    description:
      b.staff.display_name + " · Current quote changed · Customer budget · Quoted amount · Next step",
    visit: false,
  });
  // Removing budget and promise leaves the current quote in place.
  const clear = [eventId, 2, { budget_paise: null, next_promise: null }];
  assert.deepEqual(
    await race(a.staff.auth_user_id, "select crm_private.save_event_pricing($1,$2,$3) as result", clear, [
      eventId,
      2,
      { budget_paise: 1, next_promise: "stale", quote: plainQuote(2) },
    ]),
    [3, "CR003"],
  );
  assert.deepEqual(await createEvent(a.token, input), { event_id: eventId, replayed: true });
  const final = await read();
  assert(final && final.revision === 3 && final.history.length === 3);
  assert.equal(final.budget_paise, null);
  assert.deepEqual(final.quote, after.quote);
  assert.equal(final.history.at(-1)?.kind, "pricing_edited");
  assert.equal(final.next_promise, null);
  assert.equal(final.stage, "new_inquiry");
  assert.deepEqual(final.follow_ups, first.follow_ups);
  assert.deepEqual(final.functions, first.functions);
  assert.deepEqual(final.contacts, first.contacts);
  assert.equal(await editNotes(a.token, eventId, 3, "Updated by another rep"), 4);
  await assert.rejects(editPricing(b.token, { ...edit, revision: 3 }), {
    code: "CR003",
  });
  assert.equal(await editPricing(b.token, { ...edit, revision: 4 }), 5);
  const latest = await read();
  assert.equal(latest?.notes, "Updated by another rep");
  assert.equal(latest?.estimate_paise, edit.quote.amount_paise);
  assert.equal(latest?.stage, first.stage);
  await assert.rejects(saveInquiry(b.token, { ...append, match: decision }), { code: "CR003" });

  // Delete and undo each invalidate an open pricing edit, even when the function list ends up unchanged.
  assert(latest && latest.revision === 5);
  const target = { eventId, functionId: latest.functions[1].id };
  const revisedPrice = { ...edit, revision: latest.revision, quote: plainQuote(150000000) };
  const deletedRevision = await changeFunction(a.token, {
    ...target,
    action: "delete",
    revision: latest.revision,
  });
  assert.equal(deletedRevision, 6);
  await assert.rejects(editPricing(b.token, revisedPrice), { code: "CR003" });
  const deleted = await read();
  assert(deleted && deleted.revision === deletedRevision);
  assert.deepEqual(deleted.functions, [latest.functions[0]]);
  const restoredRevision = await changeFunction(a.token, {
    ...target,
    action: "restore",
    revision: deletedRevision,
  });
  assert.equal(restoredRevision, 7);
  await assert.rejects(editPricing(b.token, { ...revisedPrice, revision: deletedRevision }), {
    code: "CR003",
  });
  const restored = await read();
  assert(restored && restored.revision === restoredRevision);
  assert.deepEqual(restored.functions, latest.functions);
  for (const event of [deleted, restored]) {
    assert.equal(event.budget_paise, latest.budget_paise);
    assert.equal(event.estimate_paise, latest.estimate_paise);
    assert.equal(event.next_promise, latest.next_promise);
    assert.equal(event.notes, latest.notes);
    assert.deepEqual(event.follow_ups, latest.follow_ups);
  }
  assert.equal(await editPricing(b.token, { ...revisedPrice, revision: restoredRevision }), 8);
  const repriced = await read();
  assert(repriced && repriced.revision === 8);
  assert.equal(repriced.estimate_paise, revisedPrice.quote.amount_paise);
  assert.deepEqual(repriced.functions, latest.functions);

  // Exercise both branches of the staff intake API on a separate number.
  const incoming = {
    ...input,
    request_id: randomUUID(),
    contacts: [{ key: "payer", full_name: "Second Sample", phone: "9850001002", is_primary: true }],
    budget_paise: 0,
    quote: plainQuote(105),
    next_promise: "Send menu",
    notes: null,
  };
  const created = await saveInquiry(a.token, incoming);
  const readMatched = () => getEvent(b.client, created.event_id);
  const initial = await readMatched();
  assert(initial && initial.estimate_paise === 105 && initial.next_promise === "Send menu");
  assert.deepEqual(await saveInquiry(a.token, incoming), { ...created, replayed: true });
  assert.equal(
    await editPricing(a.token, {
      eventId: created.event_id,
      revision: 1,
      budget_paise: 0,
      next_promise: null,
    }),
    2,
  );
  const matches = await checkInquiry(b.token, incoming.contacts);
  const update = {
    ...incoming,
    request_id: randomUUID(),
    budget_paise: 987654,
    quote: plainQuote(0),
    next_promise: "Call before noon",
    notes: "Incoming only",
    match: {
      snapshot: matches.snapshot,
      people: [{ key: "payer", kind: "existing", personId: initial.contacts[0].person_id }],
      event: { kind: "update", eventId: created.event_id, revision: 2, keep_quote: true },
    },
  };
  assert.throws(() => saveInquiry(b.token, { ...update, quote: plainQuote(-1) }), { code: "invalid_input" });
  const added = await saveInquiry(b.token, update);
  assert.deepEqual(added, { event_id: created.event_id, replayed: false });
  const merged = await readMatched();
  assert(merged && merged.revision === 3 && merged.history.length === 3);
  assert.equal(merged.stage, "new_inquiry");
  assert.equal(merged.budget_paise, 0);
  assert.equal(merged.estimate_paise, 105);
  assert.equal(merged.next_promise, update.next_promise);
  assert.equal(merged.notes, null);
  assert.equal(merged.history[2].kind, "inquiry_added");
  assert.doesNotMatch(
    JSON.stringify(merged.history[2].details),
    /budget_paise|estimate_paise|next_promise|Call before noon/,
  );
  for (const change of [{ budget_paise: 1 }, { quote: plainQuote(1) }, { next_promise: "Other" }]) {
    await assert.rejects(saveInquiry(b.token, { ...update, ...change }), { code: "CR002" });
  }
  assert.equal(
    await editPricing(a.token, {
      eventId: created.event_id,
      revision: 3,
      budget_paise: null,
      next_promise: null,
    }),
    4,
  );
  const cleared = await readMatched();
  assert.deepEqual(await saveInquiry(b.token, update), { ...added, replayed: true });
  assert.deepEqual(await readMatched(), cleared);
  // A follow-up receipt belongs to its own write. A retry must not advance
  // pricing or restore the old event revision after a later edit.
  assert(cleared);
  const reminder = {
    request_id: randomUUID(),
    revision: cleared.revision,
    operation: "add",
    event_id: cleared.id,
    item: {
      assignee_staff_id: a.staff.id,
      recipient_contact_id: cleared.contacts[0].id,
      action: "call",
      due_at: "2027-01-05T12:00+05:30",
      note: "Call about catering",
    },
  };
  assert.deepEqual(await changeFollowUp(a.token, reminder), { revision: 5 });
  const price = { ...edit, eventId: cleared.id, revision: 5 };
  assert.equal(await editPricing(b.token, price), 6);
  const priced = await readMatched();
  assert(priced && priced.follow_ups.length === cleared.follow_ups.length + 1);
  assert.deepEqual(await changeFollowUp(a.token, reminder), { revision: 5 });
  await assert.rejects(editPricing(b.token, price), { code: "CR003" });
  assert.deepEqual(await readMatched(), priced);
  console.log("Pricing create, matched append, replay, access, rollback, edit contention and clear passed");
}
