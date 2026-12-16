import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  asStaff,
  createEvent,
  editNotes,
  postProgress,
  saveIntakeProgress,
} from "../src/utils/lib/crm/events.server";
import { getEvent, type getCurrentStaff } from "../src/utils/lib/crm/reads";
import { readProgress } from "../src/utils/lib/crm/progress";
import { parseEvent, type CreateEvent } from "../src/utils/lib/crm/contracts";

type Account = {
  client: SupabaseClient;
  token: string;
  staff: Awaited<ReturnType<typeof getCurrentStaff>>;
};

export async function checkProgress(
  db: Client,
  input: CreateEvent,
  owner: Account,
  editor: Account,
  outsider: Account,
  guest: SupabaseClient,
  race: (subject: string, sql: string, a: unknown[], b: unknown[]) => Promise<unknown[]>,
) {
  assert(owner.staff && editor.staff);
  const draft = {
    ...input,
    request_id: randomUUID(),
    notes: "Editable details",
    progress_note: "  Review note  ",
    contacts: input.contacts.map((c, i) => ({ ...c, phone: "987650001" + i })),
  };
  const saved = await createEvent(owner.token, draft);
  const id = saved.event_id;
  assert.deepEqual(await createEvent(owner.token, draft), { ...saved, replayed: true });
  await assert.rejects(createEvent(owner.token, { ...draft, progress_note: "Changed" }), { code: "CR002" });
  const record = await getEvent(editor.client, id);
  assert(record);
  assert.deepEqual(
    record.history.map((h) => h.kind),
    ["created", "progress_note"],
  );
  assert.deepEqual(record.history[1].details, { body: "Review note" });
  assert.equal(record.history[1].actor_staff_id, owner.staff.id);
  assert.equal(record.notes, draft.notes);

  const command = { event_id: id, request_id: randomUUID(), body: "Team only" };
  await assert.rejects(postProgress(outsider.token, command), { code: "42501" });
  for (const client of [guest, outsider.client, editor.client]) {
    const history = client.from("crm_event_history");
    const read = await history.select("id").eq("event_id", id);
    if (client === guest) assert.equal(read.error?.code, "42501");
    else assert.equal(read.data?.length, client === editor.client ? 2 : 0);
    assert.equal((await history.insert(record.history[1])).error?.code, "42501");
  }

  const sql = "select crm_private.append_progress($1,$2,$3) as result";
  const values = [id, command.request_id, command.body];
  const [first, replay] = await race(editor.staff.auth_user_id, sql, values, values);
  const post = await postProgress(editor.token, command);
  assert.deepEqual(first, { id: post.id, replayed: false });
  assert.deepEqual(replay, post);
  assert(post.replayed);
  await assert.rejects(postProgress(editor.token, { ...command, body: "Different" }), { code: "CR002" });
  await postProgress(editor.token, { ...command, request_id: randomUUID() });
  await postProgress(owner.token, command);
  const updated = await getEvent(owner.client, id);
  assert(updated);
  assert.equal(updated.owner_staff_id, owner.staff.id);
  assert.equal(updated.updated_by, record.updated_by);
  assert.equal(updated.revision, record.revision);
  assert.deepEqual(updated.follow_ups, record.follow_ups);
  assert.deepEqual(
    updated.history.slice(2).map((h) => h.actor_staff_id),
    [editor.staff.id, editor.staff.id, owner.staff.id],
  );
  assert.equal(updated.history[2].id, post.id);
  assert(updated.history.every((h) => Number.isFinite(Date.parse(h.occurred_at))));
  await editNotes(editor.token, id, record.revision, "Edited by colleague");
  const edited = await getEvent(owner.client, id);
  assert.equal(edited?.owner_staff_id, owner.staff.id);
  assert.equal(edited?.history.at(-1)?.actor_staff_id, editor.staff.id);

  const second = await createEvent(owner.token, { ...draft, request_id: randomUUID(), progress_note: " " });
  await assert.rejects(postProgress(editor.token, { ...command, event_id: second.event_id }), {
    code: "CR002",
  });
  assert.equal((await getEvent(owner.client, second.event_id))?.history.length, 1);

  const failed = parseEvent({ ...draft, request_id: randomUUID() });
  await assert.rejects(
    asStaff(owner.token, async (tx) => {
      const result = await tx.query("select crm_private.create_event($1) as saved", [JSON.stringify(failed)]);
      const target = result.rows[0].saved;
      await saveIntakeProgress(tx, target, failed.progress_note);
      // A later operation in the same save fails. Neither write may survive.
      await tx.query(sql, [target.event_id, randomUUID(), " \n "]);
    }),
    { code: "22023" },
  );
  assert.equal(
    (await db.query("select id from crm_events where request_id=$1", [failed.request_id])).rowCount,
    0,
  );

  // The newest entries must remain visible after crossing a REST page.
  await db.query(
    `
    insert into crm_event_history(event_id,actor_staff_id,kind,details)
    select $1,$2,'progress_note',jsonb_build_object('body','Entry ' || n)
    from generate_series(1,251) n`,
    [id, editor.staff.id],
  );
  const progress = await readProgress(owner.client, id, owner.staff.id);
  assert.equal(progress.names.get(editor.staff.id), editor.staff.display_name);
  assert.equal(progress.history.length, 257);
  assert.equal(new Set(progress.history.map((entry) => entry.id)).size, 257);
  assert.deepEqual(progress.history.slice(0, 6), edited?.history);
  await assert.rejects(readProgress(outsider.client, id, owner.staff.id), { code: "42501" });
  console.log("Private progress, staff attribution, intake replay, concurrent retries and rollback passed");
}
