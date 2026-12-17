import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import sharp from "sharp";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { newIntake, toInquiryCommand } from "../src/utils/lib/crm/intake";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import { markEventLost } from "../src/utils/lib/crm/outcomes.server";
import { reopenInquiry } from "../src/utils/lib/crm/reopen.server";
import type { FixtureSession } from "./crm-integration";
import { getEventWithHistory } from "./crm-record";
import {
  beginPhotos,
  discardPhotos,
  listOriginals,
  preparePage,
  putPage,
  readOriginal,
} from "../src/utils/lib/crm/photos.server";
import { readForm } from "../src/utils/lib/crm/scan.server";
import { startScannedIntake } from "../src/utils/lib/crm/scanIntake";

export async function scanIntegration(db: Client, a: FixtureSession, b: FixtureSession, outsider: string) {
  assert(a.staff && b.staff);
  const { token } = a;
  const colleague = b.token;
  const counts = async () =>
    (
      await db.query(
        "select (select count(*) from public.crm_events) events,(select count(*) from public.crm_event_history) history",
      )
    ).rows[0];
  const before = await counts();
  const id = await asStaff(token, beginPhotos);
  const selected = { draft_id: id, front: 1, back: 2 };
  const picture = async (text: string) =>
    preparePage(
      await sharp(
        Buffer.from(
          `<svg width="300" height="100"><rect width="300" height="100" fill="white"/><text x="10" y="40">${text}</text></svg>`,
        ),
      )
        .png()
        .toBuffer(),
    );
  const front = await picture("Demo dinner [x] DJ");
  const back = await picture("Budget 2?00");
  const invalid = { code: "invalid_input" };
  let calls = 0;
  async function reader(a: Buffer, b: Buffer) {
    calls++;
    assert(a.equals(front.bytes) && b.equals(back.bytes));
    return {
      pages: { front: "read", back: "read" },
      inquiry: { budget: { raw: "2?00", side: "back", uncertain: false } },
      contacts: [],
      functions: [{ name: { raw: "Demo dinner", side: "front", uncertain: false } }],
      prices: [],
      quote: {},
      next_steps: [],
      progress: [],
    };
  }
  const put = (version: number) => asStaff(token, (tx) => putPage(tx, id, "front", version, front));
  await put(1);
  await assert.rejects(readForm(token, selected, reader), invalid);
  await asStaff(token, (tx) => putPage(tx, id, "back", 2, back));
  await assert.rejects(readForm("", selected, reader), { code: "42501" });
  await assert.rejects(readForm(outsider, selected, reader), { code: "42501" });
  await assert.rejects(readForm(colleague, selected, reader), invalid);
  await assert.rejects(readForm(token, { ...selected, back: 1 }, reader), invalid);
  assert.equal(calls, 0);
  const result = await readForm(token, selected, reader);
  assert(result.inquiry.budget?.uncertain);
  assert.deepEqual(result.photos, selected);
  await assert.rejects(
    readForm(token, selected, async (a, b) => {
      await put(3); // A retake must be able to commit while inference is running.
      return reader(a, b);
    }),
    invalid,
  );
  await assert.rejects(
    readForm(token, { ...selected, front: 3 }, async (a, b) => {
      await asStaff(token, (tx) => discardPhotos(tx, id));
      return reader(a, b);
    }),
    invalid,
  );
  assert.equal(calls, 3);
  assert.deepEqual(await counts(), before);
  console.log(
    "Scan draft access, versions, retake and discard during inference, and zero event/history writes passed",
  );

  const staffId = a.staff.id;
  async function scannedInquiry(frontVersion: number, backVersion: number) {
    const draft_id = await asStaff(token, beginPhotos);
    await asStaff(token, async (tx) => {
      await putPage(tx, draft_id, "front", frontVersion, front);
      await putPage(tx, draft_id, "back", backVersion, back);
    });
    const photos = { draft_id, front: frontVersion, back: backVersion };
    const reading = await readForm(token, photos, reader);
    assert.deepEqual(reading.photos, photos);
    const initial = newIntake(new Date("2026-12-17T06:00:00Z"), staffId);
    const draft = startScannedIntake(initial, reading, 0);
    assert.equal(draft.budget, "");
    assert.equal(draft.functions[0].name, "Demo dinner");
    draft.budget = "2500";
    draft.functions[0].name = "Demo reception";
    draft.channel = "walk_in";
    draft.received_on = initial.received_on;
    draft.follow_ups = initial.follow_ups;
    Object.assign(draft.contacts[0], { full_name: "Scan guest", phone: "9876524024" });
    return { ...toInquiryCommand(draft), photos: reading.photos };
  }
  async function assertOriginals(eventId: string, photos: typeof selected) {
    await asStaff(colleague, async (tx) => {
      const { draft_id } = photos;
      assert.deepEqual(await listOriginals(tx, eventId), [{ draft_id, sides: ["front", "back"] }]);
      for (const side of ["front", "back"] as const) {
        const original = await readOriginal(tx, draft_id, side);
        assert.equal(original.version, photos[side]);
        assert.deepEqual(original.bytes, side === "front" ? front.bytes : back.bytes);
      }
    });
  }

  const first = await scannedInquiry(3, 4);
  const saved = await saveInquiry(token, first);
  assert.equal(saved.replayed, false);
  const next = await scannedInquiry(5, 6);
  const review = await checkInquiry(token, next.contacts);
  const [target] = review.events;
  assert.equal(target.id, saved.event_id);
  assert.equal(target.stage, "new_inquiry");
  assert.deepEqual(target.functions.map((f) => f.name), ["Demo reception"]);
  const budget = await db.query("select budget_paise from public.crm_events where id=$1", [target.id]);
  assert.equal(budget.rows[0].budget_paise, "250000");
  const people = [{ key: next.contacts[0].key, kind: "existing", personId: review.people[0].id }];
  const match = {
    snapshot: review.snapshot,
    people,
    event: { kind: "update", eventId: target.id, revision: target.revision },
  };

  // Another rep closes the event after the append decision, before the save.
  const loss = await markEventLost(colleague, {
    request_id: randomUUID(),
    event_id: target.id,
    revision: target.revision,
    quote_id: null,
    decision: "declined",
    reason: "Event cancelled",
  });
  const closed = await counts();
  await assert.rejects(saveInquiry(token, { ...next, match }), { code: "CR003" });
  await assert.rejects(asStaff(colleague, (tx) => readOriginal(tx, next.photos.draft_id, "front")), invalid);
  assert.deepEqual(await saveInquiry(token, first), { ...saved, replayed: true });
  assert.deepEqual(await counts(), closed);
  await assertOriginals(target.id, first.photos);

  const refreshed = await checkInquiry(token, next.contacts);
  assert.equal(refreshed.events[0].stage, "lost");
  // Even a fresh snapshot and revision cannot authorize an append to a closed event.
  await assert.rejects(
    saveInquiry(token, {
      ...next,
      match: {
        snapshot: refreshed.snapshot,
        people,
        event: { ...match.event, revision: refreshed.events[0].revision },
      },
    }),
    { code: "CR003" },
  );
  await assert.rejects(readForm(token, first.photos, reader), invalid);
  assert.deepEqual(await counts(), closed);
  const separate = await saveInquiry(token, {
    ...next,
    match: { snapshot: refreshed.snapshot, people, event: { kind: "create" } },
  });
  assert.notEqual(separate.event_id, target.id);
  await assertOriginals(separate.event_id, next.photos);
  await assertOriginals(target.id, first.photos);
  console.log("Scan corrections, originals, stale append after closure, replay and separate retry passed");

  // Restore the first event with a new owner and a separately assigned reminder.
  // A new scan with the same phone must leave both events untouched until Save.
  const read = () => getEventWithHistory(a.client, target.id);
  const lost = await read();
  assert(lost);
  await reopenInquiry(colleague, {
    request_id: randomUUID(),
    event_id: target.id,
    revision: lost.revision,
    loss_id: loss.id,
    owner_staff_id: b.staff.id,
    item: {
      action: "call",
      recipient_contact_id: lost.contacts[0].id,
      assignee_staff_id: staffId,
      due_at: "2027-04-15T09:30:00+05:30",
      note: "Reconfirm menu",
    },
  });
  const restored = await read();
  assert(restored && restored.stage === "new_inquiry");
  assert.equal(restored.owner_staff_id, b.staff.id);
  const open = restored.follow_ups.filter((item) => !item.completed_at);
  assert.equal(open.length, 1);
  assert.equal(open[0].assignee_staff_id, staffId);
  const other = await getEventWithHistory(a.client, separate.event_id);
  const incoming = await scannedInquiry(7, 8);
  await readForm(token, incoming.photos, reader);
  const matches = await checkInquiry(token, incoming.contacts);
  const current = matches.events.find((row) => row.id === target.id);
  assert(current && current.revision === restored.revision);
  const choice = { key: incoming.contacts[0].key, kind: "existing", personId: review.people[0].id };
  await assert.rejects(
    saveInquiry(token, { ...incoming, match: { ...match, people: [choice] } }),
    { code: "CR003" },
  );
  assert.deepEqual(await read(), restored);
  assert.deepEqual(await getEventWithHistory(a.client, separate.event_id), other);
  await assertOriginals(target.id, first.photos);
  await assert.rejects(asStaff(colleague, (tx) => readOriginal(tx, incoming.photos.draft_id, "back")), invalid);

  const confirmed = {
    ...incoming,
    match: {
      snapshot: matches.snapshot,
      people: [choice],
      event: { kind: "update", eventId: target.id, revision: current.revision },
    },
  };
  const appended = await saveInquiry(token, confirmed);
  assert.equal(appended.event_id, target.id);
  assert.deepEqual(await saveInquiry(token, confirmed), { ...appended, replayed: true });
  const updated = await read();
  assert(updated);
  assert.equal(updated.owner_staff_id, restored.owner_staff_id);
  assert.deepEqual(updated.follow_ups.find((item) => item.id === open[0].id), open[0]);
  assert.equal(updated.follow_ups.length, restored.follow_ups.length + 1);
  assert.equal(updated.functions.length, restored.functions.length + 1);
  const pairs = await asStaff(colleague, (tx) => listOriginals(tx, target.id));
  assert.deepEqual(pairs.map((pair) => pair.draft_id), [incoming.photos.draft_id, first.photos.draft_id]);
  assert.deepEqual(await getEventWithHistory(a.client, separate.event_id), other);
  console.log("Restored inquiry, independent assignment, stale scan refusal and explicit append passed");
}
