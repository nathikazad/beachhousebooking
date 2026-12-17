import { plainQuote } from "../src/utils/lib/crm/quotes";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { Readable } from "node:stream";
import type { NextApiRequest, NextApiResponse } from "next";
import { readForm } from "../src/utils/lib/crm/scan.server";
import handlePhotos from "../src/pages/api/crm/photos";
import sharp from "sharp";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import { createEvent } from "./crm-legacy-fixture";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { maxPhotoBytes } from "../src/utils/lib/crm/photos";
import {
  beginPhotos,
  discardPhotos,
  listOriginals,
  preparePage,
  putPage,
  readOriginal,
} from "../src/utils/lib/crm/photos.server";

// Exercise the HTTP contract against real staff transactions and storage.
async function request(token: string, method: string, query: Record<string, string>, bytes?: Buffer) {
  const req = Object.assign(Readable.from(bytes ? [bytes] : []), {
    method,
    query,
    headers: { authorization: "Bearer " + token },
  });
  let status = 0;
  let body: unknown;
  const headers = new Map<string, string>();
  const res = {
    setHeader(name: string, value: string) {
      headers.set(name, value);
    },
    status(code: number) {
      status = code;
      return this;
    },
    json(value: unknown) {
      body = value;
    },
    end(value?: Buffer) {
      body = value;
    },
  };
  await handlePhotos(req as unknown as NextApiRequest, res as unknown as NextApiResponse);
  assert.equal(headers.get("Cache-Control"), "private, no-store");
  assert.equal(headers.get("X-Content-Type-Options"), "nosniff");
  return { status, body, mime: headers.get("Content-Type") };
}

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
  const allocated = await request(token, "POST", {});
  assert.equal(allocated.status, 201);
  const draft = (allocated.body as { draft_id: string }).draft_id;
  const frontPage = await preparePage(front);
  const backPage = await preparePage(back);
  const read = (access: string, id = draft) => asStaff(access, (tx) => readOriginal(tx, id, "front"));
  const put = async (version: number, bytes: Buffer) => {
    const page = await preparePage(bytes);
    return asStaff(token, (tx) => putPage(tx, draft, "front", version, page));
  };
  const invalid = { code: "invalid_input" };
  await put(1, back);
  await put(2, front);
  await put(2, front);
  await assert.rejects(put(1, back), invalid);
  await assert.rejects(put(2, back), invalid);
  await assert.rejects(put(3, Buffer.from([255, 216, 0, 1])), invalid);
  assert.equal((await request(token, "PUT", { draft, side: "back", version: "1" }, back)).status, 204);
  const corrupt = Buffer.from("plain text instead of PNG bytes");
  const badRetake = await request(token, "PUT", { draft, side: "front", version: "3" }, corrupt);
  assert.equal(badRetake.status, 400);
  assert.deepEqual(badRetake.body, { kind: "invalid", path: "image" });
  const oversized = await request(
    token,
    "PUT",
    { draft, side: "front", version: "4" },
    Buffer.alloc(maxPhotoBytes + 1),
  );
  assert.equal(oversized.status, 413);
  assert.deepEqual(oversized.body, { kind: "invalid", path: "image" });
  assert.equal((await read(token)).version, 2);
  assert.deepEqual((await request(token, "GET", { draft, side: "back" })).body, back);
  await assert.rejects(read(colleague), invalid);
  await assert.rejects(
    asStaff(colleague, (tx) => putPage(tx, draft, "front", 4, backPage)),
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
  await assert.rejects(createEvent(token, { ...command, photos: undefined }), {
    code: "CR002",
  });
  await assert.rejects(createEvent(token, { ...command, request_id: randomUUID() }), invalid);
  const unexpectedScan = async () => assert.fail("Reader must not receive attached or expired originals");
  await assert.rejects(readForm(token, photos, unexpectedScan), { ...invalid, path: "photos.draft" });
  await assert.rejects(readForm(colleague, photos, unexpectedScan), { ...invalid, path: "photos.draft" });
  await assert.rejects(put(3, back), invalid);
  await asStaff(token, (tx) => discardPhotos(tx, draft));
  const forms = await asStaff(colleague, (tx) => listOriginals(tx, first.event_id));
  assert.deepEqual(forms, [{ draft_id: draft, sides: ["front", "back"] }]);
  assert.deepEqual((await request(colleague, "GET", { event: first.event_id })).body, forms);
  const full = await request(colleague, "GET", {
    draft,
    side: "front",
    thumb: "0",
  });
  assert.deepEqual(full, { status: 200, body: front, mime: "image/png" });
  const thumb = await request(colleague, "GET", {
    draft,
    side: "front",
    thumb: "1",
  });
  assert.deepEqual(thumb, {
    status: 200,
    body: frontPage.thumbnail,
    mime: "image/jpeg",
  });
  assert.equal((await request(outsider, "GET", { draft, side: "back" })).status, 403);
  assert.equal((await read(colleague)).version, 2);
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
    await asStaff(token, (tx) => putPage(tx, id, "front", 1, frontPage));
    return id;
  };
  const expired = await single();
  await asStaff(token, (tx) => putPage(tx, expired, "back", 2, backPage));
  await db.query("update crm_private.intake_forms set expires_at=now()-interval '1 hour' where id=$1", [
    expired,
  ]);
  await assert.rejects(read(token, expired), invalid);
  const unavailable = { ...invalid, path: "photos.draft" };
  await assert.rejects(readForm(token, { draft_id: expired, front: 1, back: 2 }, unexpectedScan), unavailable);
  await assert.rejects(
    createEvent(token, {
      ...input,
      request_id: randomUUID(),
      photos: { draft_id: expired, front: 1 },
    }),
    unavailable,
  );
  const rejected = await request(token, "PUT", { draft: expired, side: "back", version: "2" }, back);
  assert.equal(rejected.status, 400);
  assert.deepEqual(rejected.body, { kind: "invalid", path: unavailable.path });
  const discarded = await single();
  assert.equal((await request(token, "DELETE", { draft: discarded })).status, 204);
  await asStaff(token, (tx) => discardPhotos(tx, discarded));
  await assert.rejects(
    asStaff(token, (tx) => putPage(tx, discarded, "back", 2, backPage)),
    invalid,
  );
  const removed = await db.query("select 1 from crm_private.source_photos where draft_id=any($1::uuid[])", [
    [expired, discarded],
  ]);
  assert.equal(removed.rowCount, 0);
  assert.deepEqual((await read(colleague)).bytes, front);

  const contested = await single();
  const competing = () =>
    createEvent(token, {
      ...input,
      request_id: randomUUID(),
      photos: { draft_id: contested, front: 1 },
    });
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

  // A rejected first page leaves no attachment. A Back-only selection is exact.
  const backOnly = await asStaff(token, beginPhotos);
  const badFront = await request(token, "PUT", { draft: backOnly, side: "front", version: "1" }, corrupt);
  assert.equal(badFront.status, 400);
  assert.deepEqual(badFront.body, { kind: "invalid", path: "image" });
  const goodBack = await request(token, "PUT", { draft: backOnly, side: "back", version: "2" }, back);
  assert.equal(goodBack.status, 204);
  const onePage = await createEvent(token, {
    ...input,
    request_id: randomUUID(),
    photos: { draft_id: backOnly, back: 2 },
  });
  assert.deepEqual((await request(colleague, "GET", { event: onePage.event_id })).body, [
    { draft_id: backOnly, sides: ["back"] },
  ]);
  assert.deepEqual((await request(colleague, "GET", { draft: backOnly, side: "back" })).body, back);

  // Both intake paths must include the selection in the receipt. A failed
  // attach must roll back the entire inquiry, including its revision.
  const contacts = [{ key: "a", full_name: "Paper caller", phone: "9876523023", is_primary: true }];
  const intake = { ...input, contacts, follow_ups: undefined, request_id: randomUUID() };
  const initial = {
    ...intake,
    budget_paise: 12000000,
    quote: plainQuote(13000005),
    bride_name: "First bride",
    form_number: "001/A",
    progress_note: "Private first scan",
    photos: { draft_id: await single(), front: 1 },
  };
  await assert.rejects(
    saveInquiry(token, { ...initial, photos: { ...initial.photos, front: 2 } }),
    unavailable,
  );
  assert.deepEqual((await checkInquiry(token, contacts)).people, []);
  const privateNotes = async () =>
    (
      await db.query(
        `select h.details->>'body' as body from crm_event_history h
         join crm_events e on e.id=h.event_id
         where e.request_id=$1 and h.kind='progress_note' order by h.occurred_at, h.id`,
        [initial.request_id],
      )
    ).rows.map((row) => row.body);
  assert.deepEqual(await privateNotes(), []);
  const created = await saveInquiry(token, initial);
  assert.deepEqual(await saveInquiry(token, initial), { ...created, replayed: true });
  await assert.rejects(saveInquiry(token, { ...initial, photos: undefined }), { code: "CR002" });
  const review = await checkInquiry(token, contacts);
  const target = review.events.find((row) => row.id === created.event_id)!;
  const state = async () =>
    (
      await db.query(
        `select bride_name, form_number, budget_paise, estimate_paise, next_promise, revision, stage,
              (select count(*)::int from crm_functions where event_id = e.id) as functions
       from crm_events e where e.id = $1`,
        [target.id],
      )
    ).rows[0];
  const original = {
    bride_name: initial.bride_name,
    form_number: initial.form_number,
    budget_paise: "12000000",
    estimate_paise: "13000005",
    next_promise: null,
    revision: target.revision,
    stage: "new_inquiry",
    functions: intake.functions.length,
  };
  assert.deepEqual(await state(), original);
  const next = await single();
  const append = {
    ...intake,
    request_id: randomUUID(),
    photos: { draft_id: next, front: 1 },
    budget_paise: 5000,
    quote: plainQuote(6000),
    bride_name: "Second bride",
    form_number: "002/B",
    progress_note: "Private second scan",
    next_promise: "Share menu",
    match: {
      snapshot: review.snapshot,
      event: { kind: "update", eventId: target.id, revision: target.revision, keep_quote: true },
      people: [{ key: "a", kind: "existing", personId: review.people[0].id }],
    },
  };
  await asStaff(token, (tx) => putPage(tx, next, "front", 2, backPage));
  await assert.rejects(saveInquiry(token, append), unavailable);
  assert.deepEqual(await checkInquiry(token, contacts), review);
  assert.deepEqual(await state(), original);
  assert.deepEqual(await privateNotes(), [initial.progress_note]);
  const corrected = { ...append, photos: { draft_id: next, front: 2 } };
  const resultsForUpdate = await Promise.all([saveInquiry(token, corrected), saveInquiry(token, corrected)]);
  assert.notEqual(resultsForUpdate[0].replayed, resultsForUpdate[1].replayed);
  assert(resultsForUpdate.every((row) => row.event_id === target.id));
  assert.deepEqual(await state(), {
    ...original,
    next_promise: "Share menu",
    revision: target.revision + 1,
    functions: original.functions + append.functions.length,
  });
  await assert.rejects(saveInquiry(token, append), { code: "CR002" });
  await assert.rejects(saveInquiry(token, { ...corrected, quote: plainQuote(0) }), { code: "CR002" });
  await assert.rejects(saveInquiry(token, { ...corrected, progress_note: "Different" }), { code: "CR002" });
  assert.deepEqual(await privateNotes(), [initial.progress_note, append.progress_note]);
  const originals = await asStaff(colleague, (tx) => listOriginals(tx, target.id));
  assert.deepEqual(
    originals.map((row) => row.draft_id),
    [next, initial.photos.draft_id],
  );
  assert.deepEqual((await read(colleague, next)).bytes, back);
  assert.deepEqual((await read(colleague, initial.photos.draft_id)).bytes, front);
  const changes = (
    await db.query("select kind, details from crm_event_history where event_id=$1", [target.id])
  ).rows;
  assert.equal(changes.filter((row) => row.kind === "photos_attached").length, 2);
  assert.equal(changes.filter((row) => row.kind === "inquiry_added").length, 1);
  const added = changes.find((row) => row.kind === "inquiry_added");
  assert.equal(added.details.inquiry.bride_name, append.bride_name);
  assert.equal(added.details.inquiry.form_number, append.form_number);
  const visibleChanges = changes.filter((row) => row.kind !== "progress_note");
  assert(!JSON.stringify(visibleChanges).includes(initial.progress_note));
  assert(!JSON.stringify(visibleChanges).includes(append.progress_note));
  for (const { draft_id } of originals) assert(!JSON.stringify(changes).includes(draft_id));
  console.log(
    "Originals, HTTP, rollback, replay, matched updates, expiry, competing claims, discard and access passed",
  );
}
