import { getEventWithHistory as getEvent } from "./crm-record";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { asStaff, createEvent, editNotes, postProgress } from "../src/utils/lib/crm/events.server";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import { changeFollowUp } from "../src/utils/lib/crm/followUps.server";
import { editSection } from "../src/utils/lib/crm/section.server";
import { presentActivity, presentProgress } from "../src/utils/lib/crm/activity";
import { getEvent as getDetails, type getCurrentStaff } from "../src/utils/lib/crm/reads";
import { readProgress } from "../src/utils/lib/crm/progress";
import { type CreateEvent, PROGRESS_LIMIT } from "../src/utils/lib/crm/contracts";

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
  assert.deepEqual(await createEvent(owner.token, draft), {
    ...saved,
    replayed: true,
  });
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

  const ending = "\n💬 No deposit yet.";
  const body = "x".repeat(PROGRESS_LIMIT - ending.length) + ending;
  const command = { event_id: id, request_id: randomUUID(), body };
  await assert.rejects(postProgress(editor.token, { ...command, body: body + "!" }), { code: "invalid_input" });
  await assert.rejects(postProgress(outsider.token, command), {
    code: "42501",
  });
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
  assert.deepEqual(updated.history[2].details, { body, request_id: command.request_id });
  assert(updated.history.every((h) => Number.isFinite(Date.parse(h.occurred_at))));
  await editNotes(editor.token, id, record.revision, "Edited by colleague");
  const edited = await getEvent(owner.client, id);
  assert.equal(edited?.owner_staff_id, owner.staff.id);
  assert.equal(edited?.history.at(-1)?.actor_staff_id, editor.staff.id);

  const second = await createEvent(owner.token, {
    ...draft,
    request_id: randomUUID(),
    progress_note: " ",
  });
  await assert.rejects(postProgress(editor.token, { ...command, event_id: second.event_id }), {
    code: "CR002",
  });
  assert.equal((await getEvent(owner.client, second.event_id))?.history.length, 1);

  await checkInquiryProgress(db, input, owner, editor);

  // Verify the same staff directory used for historical attribution after
  // an approval is withdrawn. Leave the unrelated fixture unapproved.
  const subject = (await outsider.client.auth.getUser()).data.user!.id;
  const former = (
    await db.query(
      "insert into crm_staff(auth_user_id,display_name,active) values($1,'Past rep',false) returning id",
      [subject],
    )
  ).rows[0];
  try {
    const past = await readProgress(owner.client, id, owner.staff.id);
    assert.equal(past.names.get(former.id), "Past rep");
  } finally {
    await db.query("delete from crm_staff where id=$1", [former.id]);
  }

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
  const detail = await getDetails(owner.client, id);
  assert(detail && !("history" in detail));
  const entries = presentActivity(detail, progress.history, progress.names);
  assert.equal(entries[5].actor, editor.staff.display_name);
  assert(
    entries.every(
      ({ content }) =>
        content.type === "note" || !["Event updated", "Update unavailable"].includes(content.title),
    ),
  );
  assert.equal(progress.history.length, 257);
  assert.equal(new Set(progress.history.map((entry) => entry.id)).size, 257);
  assert.deepEqual(progress.history.slice(0, 6), edited?.history);
  await assert.rejects(readProgress(outsider.client, id, owner.staff.id), {
    code: "42501",
  });
  console.log("Private progress, staff attribution, intake replay, concurrent retries and rollback passed");
}

async function checkInquiryProgress(db: Client, input: CreateEvent, owner: Account, editor: Account) {
  assert(owner.staff && editor.staff);
  const draft = {
    ...input,
    contacts: [
      {
        key: "a",
        full_name: "Earlier name",
        phone: "9876500128",
        is_primary: true,
        relationship: "Planner",
        responsibilities: "Flowers",
      },
    ],
    follow_ups: [input.follow_ups[0]],
    request_id: randomUUID(),
    budget_paise: null,
    estimate_paise: 0,
    next_promise: "Send menu",
    notes: "Original event details",
    progress_note: "Original handoff",
  };
  const created = await saveInquiry(owner.token, draft);
  const id = created.event_id;
  assert.deepEqual(await saveInquiry(owner.token, draft), {
    ...created,
    replayed: true,
  });
  await assert.rejects(saveInquiry(owner.token, { ...draft, progress_note: "Edited" }), { code: "CR002" });
  await assert.rejects(saveInquiry(owner.token, { ...draft, estimate_paise: 1 }), { code: "CR002" });
  const original = await getEvent(owner.client, id);
  assert(original);
  assert.equal(original.revision, 1);
  assert.equal(original.budget_paise, null);
  assert.equal(original.estimate_paise, draft.estimate_paise);
  assert.equal(original.next_promise, draft.next_promise);
  assert.equal(original.notes, draft.notes);
  assert.deepEqual(original.history[1].details, { body: draft.progress_note });
  const review = await checkInquiry(editor.token, draft.contacts);
  const update = {
    ...draft,
    contacts: [{ ...draft.contacts[0], responsibilities: "Book rehearsal" }],
    owner_staff_id: editor.staff.id,
    request_id: randomUUID(),
    budget_paise: 12500000,
    estimate_paise: 11000000,
    next_promise: "Arrange tasting",
    notes: "Later inquiry details",
    progress_note: "Matched handoff",
    match: {
      snapshot: review.snapshot,
      people: [
        {
          key: "a",
          kind: "existing",
          personId: original.contacts[0].person_id,
        },
      ],
      event: { kind: "update", eventId: id, revision: original.revision },
    },
  };

  // Force the actual note insert to fail in this disposable database. Exercise
  // the production transactions, including matching and the replay receipt.
  await db.query(`alter table crm_event_history add constraint test_progress_failure
    check (kind <> 'progress_note' or details->>'body' <> 'Fail this note') not valid`);
  try {
    const failure = { progress_note: "Fail this note" };
    const fresh = {
      ...draft,
      ...failure,
      request_id: randomUUID(),
      contacts: [{ ...draft.contacts[0], phone: "9876500129" }],
    };
    await assert.rejects(createEvent(owner.token, fresh), { code: "23514" });
    await assert.rejects(saveInquiry(owner.token, fresh), { code: "23514" });
    await assert.rejects(saveInquiry(editor.token, { ...update, ...failure }), {
      code: "23514",
    });
    assert.equal(
      (await db.query("select id from crm_events where request_id=$1", [fresh.request_id])).rowCount,
      0,
    );
    assert.equal(
      (
        await db.query("select event_id from crm_private.inquiry_submissions where request_id in ($1,$2)", [
          fresh.request_id,
          update.request_id,
        ])
      ).rowCount,
      0,
    );
    assert.deepEqual(await getEvent(owner.client, id), original);
  } finally {
    await db.query("alter table crm_event_history drop constraint test_progress_failure");
  }

  const saves = await Promise.all([saveInquiry(editor.token, update), saveInquiry(editor.token, update)]);
  assert(saves.every((s) => s.event_id === id));
  assert.equal(saves.filter((s) => s.replayed).length, 1);
  await assert.rejects(saveInquiry(editor.token, { ...update, progress_note: "Edited" }), { code: "CR002" });
  await assert.rejects(saveInquiry(editor.token, { ...update, contacts: draft.contacts }), { code: "CR002" });
  await assert.rejects(saveInquiry(editor.token, { ...update, budget_paise: 1 }), { code: "CR002" });
  const record = await getEvent(owner.client, id);
  assert(record);
  assert.equal(record.owner_staff_id, owner.staff.id);
  assert.equal(record.revision, original.revision + 1);
  assert.equal(record.budget_paise, update.budget_paise);
  assert.equal(record.estimate_paise, draft.estimate_paise);
  assert.equal(record.next_promise, draft.next_promise);
  assert.equal(record.notes, draft.notes);
  assert.deepEqual(record.contacts, original.contacts);
  assert.deepEqual(
    record.history.map((h) => [h.kind, h.actor_staff_id]),
    [
      ["created", owner.staff.id],
      ["progress_note", owner.staff.id],
      ["inquiry_added", editor.staff.id],
      ["progress_note", editor.staff.id],
    ],
  );
  assert.deepEqual(record.history[1].details, { body: draft.progress_note });
  assert.deepEqual(record.history[3].details, { body: update.progress_note });
  assert(!JSON.stringify(record.history[2].details).includes("handoff"));
  const snapshot = record.history[2].details as { inquiry: { notes: string } };
  assert.equal(snapshot.inquiry.notes, update.notes);
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /progress_note|budget_paise|estimate_paise|next_promise|Send menu|Arrange tasting/,
  );
  assert(!JSON.stringify(await getDetails(owner.client, id)).includes("handoff"));

  const expectedReport = {
    notes: update.notes,
    roles: [{ name: "Earlier name", relationship: "Planner", responsibilities: "Book rehearsal" }],
  };
  for (const rep of [owner, editor]) {
    const { history, names } = await readProgress(rep.client, id, rep.staff!.id);
    const full = presentProgress(record, history, names);
    assert.deepEqual(full.map((row) => row.inquiry).filter(Boolean), [expectedReport]);
    assert.equal(full[2].actor, editor.staff.display_name);
    assert.deepEqual(full[3].content, { type: "note", body: update.progress_note });
    const preview = await readProgress(rep.client, id, rep.staff!.id, undefined, "recent");
    // The staff read includes this inquiry. Only the full timeline renders its report.
    assert(preview.history.some((row) => row.id === full[2].id));
    assert.doesNotMatch(
      JSON.stringify(presentActivity(record, preview.history, preview.names)),
      /Later inquiry details|Book rehearsal/,
    );
  }

  // Completing one of two identical reminders installs a new, independently
  // editable task. Its original recipient and due date must survive both edits.
  const item = {
    action: "visit",
    recipient_contact_id: record.contacts[0].id,
    assignee_staff_id: editor.staff.id,
    due_at: "2027-01-09T12:00:00+05:30",
  };
  const complete = await changeFollowUp(editor.token, {
    event_id: id,
    request_id: randomUUID(),
    operation: "complete",
    work_id: record.follow_ups[0].id,
    revision: record.revision,
    item,
  });
  const completed = await getEvent(owner.client, id);
  assert(completed);
  const work_id = completed.follow_ups.find((f) => f.action === "visit")!.id;
  let revision = complete.revision;
  for (const amendment of [
    { ...item, note: "For the team" },
    { ...item, assignee_staff_id: owner.staff.id },
    { ...item, due_at: "2027-01-12T11:00:00+05:30" },
  ]) {
    ({ revision } = await changeFollowUp(editor.token, {
      event_id: id,
      request_id: randomUUID(),
      operation: "edit",
      work_id,
      revision,
      item: amendment,
    }));
  }
  await editSection(owner.token, {
    eventId: id,
    revision,
    section: "contact",
    child_id: record.contacts[0].id,
    phone: draft.contacts[0].phone,
    full_name: "Corrected name",
    relationship: null,
    responsibilities: null,
  });
  await asStaff(editor.token, (tx) =>
    tx.query("update crm_events set stage='lost',updated_by=$2,revision=revision+1 where id=$1", [
      id,
      editor.staff!.id,
    ]),
  );
  const final = await getEvent(owner.client, id);
  assert(final);
  const { history, names } = await readProgress(owner.client, id, owner.staff.id);
  for (const context of [record, final]) {
    const timeline = presentProgress(context, history, names);
    assert.deepEqual(timeline[2].inquiry, expectedReport);
    const activities = timeline.slice(4);
    assert.deepEqual(
      activities.map(({ content }) => content.type === "change" && content.title),
      [
        "Follow-up completed",
        "Follow-up edited",
        "Follow-up assigned",
        "Follow-up rescheduled",
        "Contact edited",
        "Follow-ups closed",
      ],
    );
    const completion = activities[0].content;
    assert(completion.type === "change");
    assert.match(completion.description, /Call.*Earlier name.*Next.*Visit.*Earlier name.*9 Jan 2027/);
    assert(activities[0].actor === editor.staff.display_name);
    assert(activities[5].actor === editor.staff.display_name);
  }
  console.log("Matched and new intake, rollback, private payloads and historical reminder snapshots passed");
}
