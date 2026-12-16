import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import sharp from "sharp";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { asStaff, createEvent } from "../src/utils/lib/crm/events.server";
import {
  beginPhotos,
  discardPhotos,
  listOriginals,
  putPage,
  readOriginal,
} from "../src/utils/lib/crm/photos.server";

export async function photoIntegration(
  db: Client,
  input: CreateEvent,
  token: string,
  colleague: string,
  outsider: string,
) {
  const sample = (background: string) =>
    sharp({ create: { width: 24, height: 32, channels: 3, background } })
      .png()
      .toBuffer();
  const front = await sample("#327fff");
  const back = await sample("#ffaa33");
  const count = async () => (await db.query("select count(*) from public.crm_events")).rows[0].count;
  const before = await count();
  const draft = await asStaff(token, beginPhotos);
  const read = (access: string, id = draft) => asStaff(access, (tx) => readOriginal(tx, id, "front"));
  const put = (version: number, bytes: Buffer) =>
    asStaff(token, (tx) => putPage(tx, draft, "front", version, bytes));
  const invalid = { code: "invalid_input" };
  await put(1, back);
  await put(2, front);
  await put(2, front);
  await assert.rejects(put(1, back), invalid);
  await assert.rejects(put(2, back), invalid);
  await assert.rejects(put(3, Buffer.from([255, 216, 0, 1])), invalid);
  await asStaff(token, (tx) => putPage(tx, draft, "back", 1, back));
  await assert.rejects(read(colleague), invalid);
  await assert.rejects(
    asStaff(colleague, (tx) => putPage(tx, draft, "front", 4, back)),
    invalid,
  );
  await asStaff(colleague, (tx) => discardPhotos(tx, draft));
  assert.deepEqual((await read(token)).bytes, front);
  assert.equal(await count(), before);
  const photos = { draft_id: draft, front: 2, back: 1 };
  const command = { ...input, request_id: randomUUID(), photos };
  await assert.rejects(createEvent(colleague, command), invalid);
  await assert.rejects(createEvent(token, { ...command, photos: { ...photos, front: 1 } }), invalid);
  await assert.rejects(createEvent(token, { ...command, photos: { draft_id: draft, front: 2 } }), invalid);
  assert.equal(await count(), before);
  const [first, second] = await Promise.all([createEvent(token, command), createEvent(token, command)]);
  assert.equal(first.event_id, second.event_id);
  assert.notEqual(first.replayed, second.replayed);
  await assert.rejects(createEvent(token, { ...command, photos: undefined }), { code: "CR002" });
  await assert.rejects(createEvent(token, { ...command, request_id: randomUUID() }), invalid);
  await assert.rejects(put(3, back), invalid);
  await asStaff(token, (tx) => discardPhotos(tx, draft));
  const forms = await asStaff(colleague, (tx) => listOriginals(tx, first.event_id));
  assert.deepEqual(forms, [{ draft_id: draft, sides: ["front", "back"] }]);
  assert.deepEqual((await read(colleague)).bytes, front);
  assert.deepEqual((await asStaff(colleague, (tx) => readOriginal(tx, draft, "back"))).bytes, back);
  for (const access of ["", outsider]) await assert.rejects(read(access), { code: "42501" });
  const history = await db.query(
    "select count(*) from crm_event_history where event_id=$1 and kind='photos_attached'",
    [first.event_id],
  );
  assert.equal(history.rows[0].count, "1");

  const single = async () => {
    const id = await asStaff(token, beginPhotos);
    await asStaff(token, (tx) => putPage(tx, id, "front", 1, front));
    return id;
  };
  const expired = await single();
  await db.query("update crm_private.intake_forms set expires_at=now()-interval '1 hour' where id=$1", [
    expired,
  ]);
  await assert.rejects(read(token, expired), invalid);
  const discarded = await single();
  await asStaff(token, (tx) => discardPhotos(tx, discarded));
  await asStaff(token, (tx) => discardPhotos(tx, discarded));
  await assert.rejects(
    asStaff(token, (tx) => putPage(tx, discarded, "back", 2, back)),
    invalid,
  );
  const removed = await db.query("select 1 from crm_private.source_photos where draft_id=any($1::uuid[])", [
    [expired, discarded],
  ]);
  assert.equal(removed.rowCount, 0);
  assert.deepEqual((await read(colleague)).bytes, front);

  const contested = await single();
  const competing = () =>
    createEvent(token, { ...input, request_id: randomUUID(), photos: { draft_id: contested, front: 1 } });
  const results = await Promise.allSettled([competing(), competing()]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(Number(await count()), Number(before) + 2);
  const race = await single();
  // Hold the deleting transaction open. Prove a second connection is
  // waiting for that lock before allowing the delete to commit.
  const { pending } = await asStaff(token, async (tx) => {
    const pid = (await tx.query("select pg_backend_pid() as pid")).rows[0].pid;
    await discardPhotos(tx, race);
    const pending = createEvent(token, {
      ...input,
      request_id: randomUUID(),
      photos: { draft_id: race, front: 1 },
    }).then(
      () => "unexpected save",
      (error) => error.code,
    );
    const deadline = Date.now() + 5000;
    while (
      !(await db.query("select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid))", [pid])).rowCount
    ) {
      assert(Date.now() < deadline, "Save did not wait for discard");
    }
    return { pending };
  });
  assert.equal(await pending, "invalid_input");
  await assert.rejects(read(token, race), invalid);
  assert.equal(Number(await count()), Number(before) + 2);
  console.log("Originals, rollback, replay, expiry, competing claims, discard and access passed");
}
