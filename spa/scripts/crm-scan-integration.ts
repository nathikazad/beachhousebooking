import assert from "node:assert/strict";
import type { Client } from "pg";
import sharp from "sharp";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { beginPhotos, discardPhotos, preparePage, putPage } from "../src/utils/lib/crm/photos.server";
import { readForm } from "../src/utils/lib/crm/scan.server";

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
}
