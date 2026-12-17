import sharp from "sharp";
import { beginPhotos, preparePage, putPage, listOriginals } from "../src/utils/lib/crm/photos.server";
import assert from "node:assert/strict";
import type { Client } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { asStaff, createEvent, editPricing } from "../src/utils/lib/crm/events.server";
import { readCurrentOffer } from "../src/utils/lib/crm/quotes.server";
import { plainQuote } from "../src/utils/lib/crm/quotes";
import { getEventWithHistory as getEvent } from "./crm-record";
import type { CrmRows } from "../src/utils/lib/crm/database.types";
import { functionChoices, type FunctionChoices } from "../src/utils/lib/crm/functionChoices";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";

type Session = { client: SupabaseClient; token: string; staff: CrmRows["crm_staff"] | null };
type Race = (subject: string, sql: string, first: unknown[], second: unknown[]) => Promise<unknown[]>;

export async function quoteIntegration(db: Client, a: Session, b: Session, outsider: Session, race: Race) {
  assert(a.staff && b.staff);
  const finances = async () =>
    (
      await db.query(`select
    (select jsonb_agg(p order by p.id) from public.booking_payments p) as payments,
    (select jsonb_agg(d order by d.booking_id) from public.booking_security_deposits d) as deposits`)
    ).rows;
  const before = await finances();
  const original = {
    ...plainQuote(35000000),
    gst: "extra_18" as const,
    inclusions: "Kitchen and valet",
    extras: [{ name: "Room", price_paise: 100005 }],
    deposit_paise: 2500000,
    deposit_terms: "Return after inspection",
    other_terms: "Valid in July",
    revision_note: "Call first",
  };
  const input: CreateEvent = {
    request_id: crypto.randomUUID(),
    owner_staff_id: a.staff.id,
    received_on: "2026-12-17",
    channel: "call",
    contacts: [{ key: "q", full_name: "Quote Sample", phone: "9850001111", is_primary: true }],
    functions: [{ name: "Lunch" }, { name: "Wedding" }],
    follow_ups: [
      { recipient_key: "q", action: "call", assignee_staff_id: a.staff.id, due_at: "2027-01-01T10:00+05:30" },
    ],
    budget_paise: 30000000,
    notes: "Private",
    quote: original,
  };
  const saved = await createEvent(a.token, input);
  const eventId = saved.event_id;
  const snapshot = () => asStaff(b.token, (tx) => readCurrentOffer(tx, eventId));
  const first = await snapshot();
  assert(first && first.version_id && first.amount_paise === original.amount_paise);
  assert(
    !("revision_note" in first || "budget_paise" in first || "notes" in first || "next_promise" in first),
  );
  const versions = async () => {
    const { data, error } = await b.client
      .from("crm_quote_versions")
      .select("*")
      .eq("event_id", eventId)
      .order("created_at");
    if (error) throw error;
    return data!;
  };
  const initial = await versions();
  assert.equal(initial.length, 1);
  assert.deepEqual((await outsider.client.from("crm_quote_versions").select("*")).data, []);
  await assert.rejects(
    asStaff(outsider.token, (tx) => readCurrentOffer(tx, eventId)),
    { code: "42501" },
  );
  for (const op of ["delete from crm_quote_versions", "update crm_quote_versions set amount_paise=1"]) {
    await assert.rejects(db.query(op + " where id=$1", [first.version_id]), { code: "23514" });
  }
  const edit = {
    eventId,
    revision: 1,
    budget_paise: 0,
    next_promise: "Call",
    quote: original,
  };
  const save = (command: unknown) => editPricing(b.token, command);
  await assert.rejects(save({ ...edit, estimate_paise: 100 }), { code: "invalid_input" });
  await assert.rejects(save({ ...edit, quote: { ...original, option_id: crypto.randomUUID() } }), {
    code: "invalid_input",
  });
  await assert.rejects(save({ ...edit, quotes: { options: [] } }), { code: "invalid_input" });
  // A budget change must not duplicate the quote or change its history.
  assert.equal(await save(edit), 2);
  assert.deepEqual(await snapshot(), first);
  assert.equal(await save({ ...edit, revision: 2 }), 2);
  assert.deepEqual(await versions(), initial);
  const revised = { ...original, amount_paise: 32500005, deposit_paise: 0, inclusions: "Kitchen" };
  const price = { budget_paise: 0, next_promise: "Call", quote: revised };
  const sql = "select crm_private.save_event_pricing($1,$2,$3) as result";
  assert.deepEqual(
    await race(
      b.staff.auth_user_id,
      sql,
      [eventId, 2, price],
      [eventId, 2, { ...price, quote: { ...revised, inclusions: "Stale attempt" } }],
    ),
    [3, "CR003"],
  );
  const changed = await versions();
  assert.equal(changed.length, 2);
  assert.deepEqual(changed[0], initial[0]);
  const current = await snapshot();
  assert(current && current.amount_paise === revised.amount_paise);
  assert.equal(current.inclusions, "Kitchen");
  assert.equal(current.deposit_paise, 0);
  assert.notEqual(first.version_id, current.version_id);
  assert.equal(
    (await listTimeline(a.client, a.staff.id)).find((row) => row.id === eventId)?.estimatePaise,
    revised.amount_paise,
  );
  const terms = { ...revised, gst: "included" as const, revision_note: null, other_terms: "Until August" };
  assert.equal(await save({ ...edit, revision: 3, quote: terms }), 4);
  assert.equal(await save({ ...edit, revision: 4, quote: terms }), 4);
  const record = await getEvent(a.client, eventId);
  assert(record && record.revision === 4 && record.stage === "new_inquiry");
  assert.deepEqual(record.quote, terms);
  assert.equal(record.previous_quotes.length, 2);
  assert.equal(record.previous_quotes[1].id, first.version_id);
  assert.equal(record.previous_quotes[1].actor?.display_name, a.staff.display_name);
  assert.equal(record.previous_quotes[0].id, current.version_id);
  assert.deepEqual(
    record.history.map((row) => row.kind),
    ["created", "pricing_edited", "quote_edited", "quote_edited"],
  );
  assert.equal(record.history[3].actor_staff_id, b.staff.id);
  assert.equal(record.functions.length, 2);
  assert.equal(record.notes, input.notes);
  assert.equal(record.estimate_paise, terms.amount_paise);
  assert.doesNotMatch(JSON.stringify(record.history), /Call first|Kitchen|Until August/);
  assert.deepEqual(await createEvent(a.token, input), { event_id: eventId, replayed: true });
  assert.deepEqual(await getEvent(a.client, eventId), record);

  // The event lock and immutable version must both roll back if history fails.
  await db.query(`alter table crm_event_history add constraint test_quote_history_fail
    check(kind <> 'quote_edited' or event_id <> '${eventId}') not valid`);
  try {
    await assert.rejects(save({ ...edit, revision: 4 }), { code: "23514" });
  } finally {
    await db.query("alter table crm_event_history drop constraint test_quote_history_fail");
  }
  assert.deepEqual(await getEvent(a.client, eventId), record);

  // Photos and pricing use the same receipt. Rejecting a photo must roll
  // back even an already appended quote, then allow a corrected retry.
  const page = await preparePage(
    await sharp({ create: { width: 24, height: 32, channels: 3, background: "#55aa33" } })
      .png()
      .toBuffer(),
  );
  async function photo(token: string) {
    const draft_id = await asStaff(token, beginPhotos);
    await asStaff(token, (tx) => putPage(tx, draft_id, "front", 1, page));
    return { draft_id, front: 1 };
  }
  const dinner: FunctionChoices = {
    ...functionChoices(),
    venues: ["Glass House"],
    kitchen: "yes",
    stay_requested: "no",
  };
  const outside: FunctionChoices = {
    ...functionChoices(),
    venues: ["Annex"],
    valet: "unsure",
    stay_requested: "yes",
  };
  const incoming = {
    photos: await photo(a.token),
    ...input,
    functions: [{ name: "Dinner", choices: dinner, guest_count: 15 }],
    request_id: crypto.randomUUID(),
    contacts: [{ key: "q", full_name: "Offer Sample", phone: "9850001112", is_primary: true }],
    quote: undefined,
  };
  const manual = await saveInquiry(a.token, incoming);
  const existing = await getEvent(a.client, manual.event_id);
  assert(existing && existing.estimate_paise === null && !existing.quote);
  assert.deepEqual(functionChoices(existing.functions[0].choices), dinner);
  assert(!existing.history.some((row) => row.kind === "quote_edited"));
  const match = await checkInquiry(b.token, incoming.contacts);
  const update = {
    ...incoming,
    photos: await photo(b.token),
    functions: [{ name: "Reception", choices: outside, guest_count: 8 }],
    request_id: crypto.randomUUID(),
    quote: { ...plainQuote(500), revision_note: "Confidential" },
    match: {
      snapshot: match.snapshot,
      people: [{ key: "q", kind: "existing", personId: existing.contacts[0].person_id }],
      event: { kind: "update", eventId: existing.id, revision: existing.revision },
    },
  };
  await assert.rejects(saveInquiry(b.token, { ...update, photos: { ...update.photos, front: 2 } }), {
    code: "invalid_input",
  });
  assert.deepEqual(await getEvent(a.client, existing.id), existing);
  await saveInquiry(b.token, update);
  assert((await saveInquiry(b.token, update)).replayed);
  const combined = await getEvent(a.client, existing.id);
  assert(combined && combined.estimate_paise === 500 && combined.current_quote_version_id);
  assert.deepEqual(combined.quote, update.quote);
  assert.deepEqual(combined.previous_quotes, []);
  assert.deepEqual(
    combined.functions.map((row) => functionChoices(row.choices)),
    [dinner, outside],
  );
  assert.deepEqual(
    combined.functions.map((f) => f.guest_count),
    [15, 8],
  );
  const additions = combined.history.filter((row) => row.kind === "quote_edited");
  assert.equal(additions.length, 1);
  assert.equal(additions[0].actor_staff_id, b.staff.id);
  assert.deepEqual(additions[0].details, {
    revision: combined.revision,
    source: "inquiry",
    fields: ["estimate_paise"],
    previous_version_id: null,
    current_version_id: combined.current_quote_version_id,
    previous_estimate_paise: null,
    amount_paise: 500,
  });
  assert.doesNotMatch(JSON.stringify(combined.history), /Confidential|revision_note|quote_options/);
  const forms = await asStaff(a.token, (tx) => listOriginals(tx, existing.id));
  assert.deepEqual(
    forms.map((form) => form.draft_id),
    [update.photos.draft_id, incoming.photos.draft_id],
  );
  for (const form of forms) assert(!JSON.stringify(combined.history).includes(form.draft_id));
  // Neither a new inquiry nor a changed retry may replace a price silently.
  const fresh = await checkInquiry(b.token, incoming.contacts);
  assert.equal(fresh.events[0].has_quote, true);
  const third = {
    ...update,
    request_id: crypto.randomUUID(),
    photos: undefined,
    quote: plainQuote(750),
    match: {
      ...update.match,
      snapshot: fresh.snapshot,
      event: { ...update.match.event, revision: combined.revision },
    },
  };
  await assert.rejects(saveInquiry(b.token, third), { code: "CR003" });
  assert.deepEqual(await getEvent(a.client, existing.id), combined);
  const confirmed = {
    ...third,
    match: { ...third.match, event: { ...third.match.event, keep_quote: true } },
  };
  await saveInquiry(b.token, confirmed);
  assert((await saveInquiry(b.token, confirmed)).replayed);
  await assert.rejects(saveInquiry(b.token, third), { code: "CR002" });
  const final = await getEvent(a.client, existing.id);
  assert(final);
  assert.equal(final.current_quote_version_id, combined.current_quote_version_id);
  assert.deepEqual(final.quote, update.quote);
  assert.equal(final.previous_quotes.length, 0);
  assert.equal(final.functions.length, 3);
  // No version can be attached to a second event, even for the same amount.
  await assert.rejects(
    db.query("update crm_events set current_quote_version_id=$1, estimate_paise=$2 where id=$3", [
      first.version_id,
      first.amount_paise,
      existing.id,
    ]),
    { code: "23503" },
  );

  // More than a page of history, all newer than the explicit current version.
  await db.query(
    `insert into crm_quote_versions(event_id,amount_paise,actor_staff_id,extras,created_at)
       select $1::uuid,n,$2::uuid,'[]'::jsonb,now()+interval '1 day' from generate_series(1,1001) n`,
    [existing.id, a.staff.id],
  );
  const long = await getEvent(a.client, existing.id);
  assert(long && long.previous_quotes.length === 1001);
  assert.equal(new Set(long.previous_quotes.map((row) => row.id)).size, 1001);
  assert.equal(long.current_quote_version_id, combined.current_quote_version_id);
  assert.deepEqual(long.quote, update.quote);
  assert.deepEqual(await finances(), before);
  console.log(
    "One current event quote, terms, replay, contention, matched photos, history and unchanged Booking finances passed",
  );
}
