import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { asStaff, createEvent, editNotes, editPricing } from "../src/utils/lib/crm/events.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { getEvent } from "../src/utils/lib/crm/reads";
import { applyInquiryPricing } from "../src/utils/lib/crm/pricing.server";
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
    estimate_paise: 0,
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
  for (const change of [{ estimate_paise: 105 }, { next_promise: "Changed" }]) {
    await assert.rejects(createEvent(a.token, { ...input, ...change }), { code: "CR002" });
  }

  // Exercise the append hook inside a parent write. Roll it back, including all answers.
  const rollback = new Error("rollback");
  await assert.rejects(
    asStaff(a.token, async (db) => {
      await db.query("select id from public.crm_events where id=$1 for no key update", [eventId]);
      await applyInquiryPricing(
        db,
        { ...input, budget_paise: 500, estimate_paise: 600, notes: "Later", next_promise: "Later" },
        saved,
      );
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
    estimate_paise: 123456789,
    next_promise: "Confirm timing",
  };
  await assert.rejects(editPricing(outsider.token, edit), { code: "42501" });
  for (const invalid of [-1, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(
      asStaff(b.token, (db) =>
        db.query("select crm_private.edit_pricing($1,1,null,$2,null)", [eventId, invalid]),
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
  assert.equal(after.history[1].kind, "pricing_edited");
  assert.deepEqual(after.history[1].details, {
    revision: 2,
    fields: ["budget_paise", "estimate_paise", "next_promise"],
  });
  const clear = [eventId, 2, null, null, null];
  assert.deepEqual(
    await race(a.staff.auth_user_id, "select crm_private.edit_pricing($1,$2,$3,$4,$5) as result", clear, [
      eventId,
      2,
      1,
      2,
      "stale",
    ]),
    [3, "CR003"],
  );
  assert.deepEqual(await createEvent(a.token, input), { event_id: eventId, replayed: true });
  const final = await read();
  assert(final && final.revision === 3 && final.history.length === 3);
  assert.equal(final.budget_paise, null);
  assert.equal(final.estimate_paise, null);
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
  assert.equal(latest?.estimate_paise, edit.estimate_paise);
  assert.equal(latest?.stage, first.stage);
  console.log("Pricing create, replay, access, merge rollback, edit contention and clear passed");
}
