import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import sharp from "sharp";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { newIntake, toInquiryCommand } from "../src/utils/lib/crm/intake";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import { markEventLost } from "../src/utils/lib/crm/outcomes.server";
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

export async function scanIntegration(db: Client, token: string, colleague: string, outsider: string) {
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
      functions: [{ name: { raw: "Demo dinner", side: "front", uncertain: false }, stays: [] }],
      quotes: [],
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

  const staffId = await asStaff(token, async (tx) => {
    const { rows } = await tx.query("select public.crm_current_staff_id() as id");
    return rows[0].id;
  });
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
  await markEventLost(colleague, {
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
}
