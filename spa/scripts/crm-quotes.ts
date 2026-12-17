import sharp from "sharp";
import { beginPhotos, preparePage, putPage, listOriginals } from "../src/utils/lib/crm/photos.server";
import { quoteBook } from "../src/utils/lib/crm/quoteHistory";
import assert from "node:assert/strict";
import type { Client } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { createEvent } from "./crm-legacy-fixture";
import { asStaff, editPricing } from "../src/utils/lib/crm/events.server";
import { editQuotePricing, readCurrentOffer } from "../src/utils/lib/crm/quotes.server";
import { plainOption, putOption } from "../src/utils/lib/crm/quotes";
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
  const glass = {
    ...plainOption(35000000, "Glass House"),
    gst: "extra_18" as const,
    inclusions: "Kitchen and valet",
    extras: [{ name: "Room", price_paise: 100005 }],
    deposit_paise: 2500000,
    deposit_terms: "Return after inspection",
    revision_note: "Call first",
  };
  const lawn = plainOption(42000000, "Lawn");
  const quotes = putOption(putOption(undefined, glass), lawn);
  const input: CreateEvent = {
    request_id: crypto.randomUUID(),
    owner_staff_id: a.staff.id,
    received_on: "2026-12-17",
    channel: "call",
    contacts: [{ key: "q", full_name: "Quote Sample", phone: "9850001111", is_primary: true }],
    functions: [{ name: "Wedding" }],
    follow_ups: [
      { recipient_key: "q", action: "call", assignee_staff_id: a.staff.id, due_at: "2027-01-01T10:00+05:30" },
    ],
    budget_paise: 30000000,
    notes: "Private",
    quotes,
  };
  const saved = await createEvent(a.token, input);
  const eventId = saved.event_id;
  const snapshot = () => asStaff(b.token, (tx) => readCurrentOffer(tx, eventId));
  const first = await snapshot();
  assert(first && first.version_id && first.amount_paise === glass.amount_paise);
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
  assert.equal(initial.length, 2);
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
    estimate_paise: glass.amount_paise,
    quotes: putOption(quotes, { ...lawn, gst: "included" }),
  };
  const save = (command: Parameters<typeof editQuotePricing>[1]) =>
    asStaff(b.token, (tx) => editQuotePricing(tx, command));
  await assert.rejects(save({ ...edit, estimate_paise: 100 }), { code: "22023" });
  assert.deepEqual(await versions(), initial);
  assert.equal(await save(edit), 2);
  assert.deepEqual(await snapshot(), first);
  assert.equal(await save({ ...edit, revision: 2 }), 2);
  // The SQL boundary compares terms, ignoring any extra version metadata.
  const withMetadata = edit.quotes.options.map((item) => ({ ...item, version: 99 }));
  assert.equal(await save({ ...edit, revision: 2, quotes: { ...edit.quotes, options: withMetadata } }), 2);
  assert.equal((await versions()).length, 3);
  const revised = { ...glass, amount_paise: 32500005, deposit_paise: 0, inclusions: "Kitchen" };
  const next = {
    ...edit,
    revision: 2,
    estimate_paise: revised.amount_paise,
    quotes: putOption(edit.quotes, revised),
  };
  const args = [eventId, 2, JSON.stringify(next)];
  assert.deepEqual(
    await race(a.staff.auth_user_id, "select crm_private.edit_quote_pricing($1,$2,$3) as result", args, args),
    [3, "CR003"],
  );
  const changed = await versions();
  assert.deepEqual(changed.slice(0, 2), initial);
  assert.equal(changed.length, 4);
  assert.equal(changed[2].actor_staff_id, b.staff.id);
  assert.equal(changed[3].actor_staff_id, a.staff.id);
  const current = await snapshot();
  assert.equal(current?.amount_paise, revised.amount_paise);
  assert.equal(current?.deposit_paise, 0);
  assert.equal(current?.gst, "extra_18");
  assert.deepEqual(current?.extras, glass.extras);
  assert.equal(
    (await listTimeline(a.client, a.staff.id)).find((row) => row.id === eventId)?.estimatePaise,
    revised.amount_paise,
  );
  assert.equal(
    await save({
      ...next,
      revision: 3,
      quotes: { ...next.quotes, current_option_id: lawn.option_id },
      estimate_paise: lawn.amount_paise,
    }),
    4,
  );
  assert.equal((await snapshot())?.gst, "included");
  assert.equal((await versions()).length, 4);
  const record = await getEvent(a.client, eventId);
  assert(record && record.revision === 4 && record.stage === "new_inquiry");
  assert.equal(record.estimate_paise, lawn.amount_paise);
  assert.deepEqual(quoteBook(record.packages, record.current_quote_version_id), {
    ...next.quotes,
    current_option_id: lawn.option_id,
  });
  assert.equal(record.packages[0].versions[0].actor.display_name, a.staff.display_name);
  assert.equal(record.history.at(-1)?.kind, "quote_edited");
  assert.equal(record.history.at(-1)?.actor_staff_id, b.staff.id);
  assert.equal(
    (await listTimeline(a.client, a.staff.id)).find((row) => row.id === eventId)?.estimatePaise,
    lawn.amount_paise,
  );
  assert.deepEqual(
    record.history.map((row) => row.kind),
    ["created", "quote_edited", "quote_edited", "quote_edited"],
  );
  assert.equal(record.history[1].actor_staff_id, b.staff.id);
  assert.deepEqual(record.history[1].details, {
    revision: 2,
    fields: ["budget_paise", "next_promise"],
    version_ids: [changed[2].id],
    previous_version_id: first.version_id,
    current_version_id: first.version_id,
    previous_estimate_paise: glass.amount_paise,
    amount_paise: glass.amount_paise,
  });
  assert.deepEqual(record.history[3].details, {
    revision: 4,
    fields: ["estimate_paise"],
    version_ids: [],
    previous_version_id: current?.version_id,
    current_version_id: changed[2].id,
    previous_estimate_paise: revised.amount_paise,
    amount_paise: lawn.amount_paise,
  });
  assert(record.quotes);
  const pricingOnly = {
    eventId,
    revision: record.revision,
    quotes: record.quotes,
    estimate_paise: lawn.amount_paise,
    budget_paise: 12345,
    next_promise: "Private next step",
  };
  assert.equal(await editPricing(b.token, pricingOnly), 5);
  assert.equal(await editPricing(b.token, { ...pricingOnly, revision: 5 }), 5);
  const repriced = await getEvent(a.client, eventId);
  assert(repriced && repriced.history.length === 5);
  assert.equal(repriced.current_quote_version_id, record.current_quote_version_id);
  assert.deepEqual(await versions(), changed);
  assert.equal(repriced.history[4].kind, "pricing_edited");
  assert.equal(repriced.history[4].actor_staff_id, b.staff.id);
  assert.deepEqual(repriced.history[4].details, { revision: 5, fields: ["budget_paise", "next_promise"] });
  assert.deepEqual(await createEvent(a.token, input), { ...saved, replayed: true });
  await assert.rejects(createEvent(a.token, { ...input, quotes: next.quotes }), { code: "CR002" });
  await assert.rejects(db.query("update crm_events set estimate_paise=0 where id=$1", [eventId]), {
    code: "23503",
  });
  const other = await createEvent(a.token, { ...input, request_id: crypto.randomUUID(), quotes: undefined });
  await assert.rejects(save({ ...edit, eventId: other.event_id }), { code: "23505" });
  await assert.rejects(
    db.query("update crm_events set current_quote_version_id=$1,estimate_paise=$2 where id=$3", [
      first.version_id,
      glass.amount_paise,
      other.event_id,
    ]),
    { code: "23503" },
  );
  const otherId = other.event_id;
  const readOther = () => asStaff(b.token, (tx) => readCurrentOffer(tx, otherId));
  assert.equal(await readOther(), null);
  await asStaff(a.token, (tx) => tx.query("select crm_private.edit_pricing($1,1,null,105,null)", [otherId]));
  assert.equal((await readOther())?.amount_paise, 105);
  assert.equal((await readOther())?.version_id, null);
  const option = plainOption(0, "Revised");
  const conversion = {
    ...edit,
    eventId: otherId,
    revision: 2,
    estimate_paise: 0,
    estimate_option_id: option.option_id,
    quotes: putOption(undefined, option),
  };
  await assert.rejects(save({ ...conversion, estimate_option_id: crypto.randomUUID() }), { code: "22023" });
  assert.equal(await editPricing(b.token, conversion), 3);
  const converted = await getEvent(a.client, otherId);
  assert(converted && converted.packages.length === 1);
  assert.equal(converted.packages[0].id, option.option_id);
  assert.equal(converted.packages[0].versions[0].name, "Original estimate");
  assert.deepEqual(
    converted?.packages[0].versions.map((row) => row.amount_paise),
    [105, 0],
  );
  assert.equal((await readOther())?.amount_paise, 0);
  const appended = putOption(undefined, plainOption(888, "Late alternative"));
  await asStaff(a.token, (tx) =>
    tx.query("select crm_private.add_inquiry_quotes($1,$2)", [otherId, JSON.stringify(appended)]),
  );
  assert.equal((await readOther())?.option_id, option.option_id);
  assert.equal((await getEvent(a.client, otherId))?.packages.length, 2);
  await assert.rejects(
    asStaff(a.token, (tx) => tx.query("select crm_private.edit_pricing($1,3,null,105,null)", [otherId])),
    { code: "23503" },
  );

  await checkPlainEstimateOptions(a, b, input);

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
  const dinner: FunctionChoices = { ...functionChoices(), venues: ["Glass House"], kitchen: "yes", stay_requested: "yes" };
  const outside: FunctionChoices = { ...functionChoices(), venues: ["Annex"], valet: "unsure", stay_requested: "yes" };
  const incoming = {
    photos: await photo(a.token),
    ...input, follow_ups:undefined,
    functions: [{ name: "Dinner", choices: dinner, stays: [{ property: "Glass House", guest_count: 15 }] }],
    request_id: crypto.randomUUID(),
    contacts: [{ key: "q", full_name: "Offer Sample", phone: "9850001112", is_primary: true }],
    quotes: putOption(undefined, plainOption(405, "Dinner")),
  };
  const manual = await saveInquiry(a.token, incoming);
  const existing = await getEvent(a.client, manual.event_id);
  assert(existing && existing.estimate_paise === 405 && existing.quotes);
  assert.deepEqual(functionChoices(existing.functions[0].choices), dinner);
  assert(!existing.history.some((row) => row.kind === "quote_edited"));
  const match = await checkInquiry(b.token, incoming.contacts);
  const update = {
    ...incoming,
    photos: await photo(b.token),
    functions: [{ name: "Reception", choices: outside, stays: [{ property: "Blue House", guest_count: 8 }] }],
    request_id: crypto.randomUUID(),
    quotes: putOption(undefined, { ...plainOption(500, "Outdoor"), revision_note: "Confidential" }),
    match: {
      snapshot: match.snapshot,
      people: [{ key: "q", kind: "existing", personId: existing.contacts[0].person_id }],
      event: { kind: "update", eventId: existing.id, revision: existing.revision },
    },
  };
  await assert.rejects(saveInquiry(b.token, { ...update, photos: { ...update.photos, front: 2 } }), {
    code: "invalid_input",
  });
  assert.equal((await getEvent(a.client, existing.id))?.packages.length, 1);
  assert.deepEqual((await getEvent(a.client, existing.id))?.functions, existing.functions);
  await saveInquiry(b.token, update);
  assert((await saveInquiry(b.token, update)).replayed);
  const combined = await getEvent(a.client, existing.id);
  assert(combined && combined.packages.length === 2 && combined.estimate_paise === 405);
  assert.deepEqual(combined.functions.map((row) => functionChoices(row.choices)), [dinner, outside]);
  assert.deepEqual(combined.functions.map(row => row.stays.map(s => [s.property, s.guest_count])),
    [[["Glass House", 15]], [["Blue House", 8]]]);
  assert.equal(combined.current_quote_version_id, existing.current_quote_version_id);
  const additions = combined.history.filter((row) => row.kind === "quote_edited");
  assert.equal(additions.length, 1);
  assert.equal(additions[0].actor_staff_id, b.staff.id);
  assert.deepEqual(additions[0].details, {
    revision: combined.revision,
    source: "inquiry",
    version_ids: [combined.packages[1].versions[0].id],
    previous_version_id: existing.current_quote_version_id,
    current_version_id: existing.current_quote_version_id,
  });
  assert.doesNotMatch(JSON.stringify(combined.history), /Confidential|revision_note|quote_options/);
  const forms = await asStaff(a.token, (tx) => listOriginals(tx, existing.id));
  assert.deepEqual(
    forms.map((form) => form.draft_id),
    [update.photos.draft_id, incoming.photos.draft_id],
  );
  for (const form of forms) assert(!JSON.stringify(combined.history).includes(form.draft_id));
  const samePrice = putOption(combined.quotes!, {
    ...existing.quotes.options[0],
    gst: "included",
    deposit_terms: "Return next day",
  });
  await editPricing(b.token, {
    ...edit,
    eventId: existing.id,
    revision: combined.revision,
    estimate_paise: 405,
    quotes: samePrice,
  });
  const final = await getEvent(a.client, existing.id);
  assert(final && final.notes === input.notes);
  assert.deepEqual(final.functions, combined.functions);
  assert.deepEqual(
    final.packages[0].versions.map((v) => v.gst),
    [null, "included"],
  );
  assert.equal(
    (await listTimeline(a.client, a.staff.id)).find((row) => row.id === existing.id)?.estimatePaise,
    405,
  );
  // A long negotiation must still open with both the first and selected versions.
  const latest = final.packages[0].versions.at(-1)!;
  await db.query(
    `with extended as (
       insert into crm_quote_versions(event_id,option_id,version,name,amount_paise,actor_staff_id,extras)
         select $1::uuid,$2::uuid,n,'Long history',n,$3::uuid,'[]'::jsonb from generate_series(3,1001) n
         returning id, version, amount_paise
     )
     update crm_events e set current_quote_version_id=q.id,estimate_paise=q.amount_paise,
       revision=revision+1 from extended q where e.id=$1 and q.version=1001`,
    [existing.id, latest.option_id, a.staff.id],
  );
  const long = await getEvent(a.client, existing.id);
  assert(long && long.packages[0].versions.length === 1001);
  assert.equal(long.packages[0].versions[0].id, existing.packages[0].versions[0].id);
  assert.equal(long.quotes?.options[0].amount_paise, 1001);
  assert.equal(long.packages[1].versions.length, 1);
  assert.deepEqual(await finances(), before);
  console.log(
    "Quote isolation, original terms, selection, rollback, concurrent edits and unchanged Booking finances passed",
  );
}

async function checkPlainEstimateOptions(a: Session, b: Session, input: CreateEvent) {
  assert(b.staff);
  const edit = { revision: 1, budget_paise: input.budget_paise, next_promise: null };
  // A new selection need not be a revision of the original estimate.
  const plain = { ...input, follow_ups: undefined, quotes: undefined, estimate_paise: 0 };
  const separate = await createEvent(a.token, { ...plain, request_id: crypto.randomUUID() });
  const alternative = plainOption(220, "Alternative");
  const selectNew = {
    ...edit,
    eventId: separate.event_id,
    estimate_paise: alternative.amount_paise,
    quotes: putOption(undefined, alternative),
  };
  assert.equal(await editPricing(b.token, selectNew), 2);
  assert.equal(await editPricing(b.token, { ...selectNew, revision: 2 }), 2);
  const independent = await getEvent(a.client, separate.event_id);
  assert(independent && independent.packages.length === 2);
  assert.equal(independent.quotes?.current_option_id, alternative.option_id);
  assert.deepEqual(
    independent.packages.map((pkg) => pkg.versions.map((v) => [v.name, v.amount_paise])),
    [[["Original estimate", 0]], [["Alternative", 220]]],
  );

  // Put the selected alternative first and the continuing option second.
  const reorder = await createEvent(a.token, { ...plain, request_id: crypto.randomUUID() });
  const selected = plainOption(300, "New selection");
  const continuing = plainOption(400, "Revised original");
  assert.equal(
    await editPricing(b.token, {
      ...edit,
      eventId: reorder.event_id,
      estimate_paise: selected.amount_paise,
      estimate_option_id: continuing.option_id,
      quotes: putOption(putOption(undefined, selected), continuing),
    }),
    2,
  );
  const reordered = await getEvent(a.client, reorder.event_id);
  assert(reordered && reordered.packages.length === 2);
  assert.equal(reordered.quotes?.current_option_id, selected.option_id);
  assert.deepEqual(
    reordered.packages.map((pkg) => [pkg.id, pkg.versions.map((v) => v.amount_paise)]),
    [[continuing.option_id, [0, 400]], [selected.option_id, [300]]],
  );

  // A matched inquiry adds its own offer while keeping the plain estimate current.
  const intake = {
    ...plain,
    request_id: crypto.randomUUID(),
    contacts: [{ key: "q", full_name: "Plain Estimate", phone: "9850001113", is_primary: true }],
  };
  const original = await saveInquiry(a.token, intake);
  const prior = await getEvent(a.client, original.event_id);
  assert(prior && prior.current_quote_version_id === null && prior.estimate_paise === 0);
  const offered = plainOption(650, "New offer");
  const addOffer = {
    ...intake,
    request_id: crypto.randomUUID(),
    estimate_paise: offered.amount_paise,
    quotes: putOption(undefined, offered),
    match: {
      snapshot: (await checkInquiry(b.token, intake.contacts)).snapshot,
      people: [{ key: "q", kind: "existing", personId: prior.contacts[0].person_id }],
      event: { kind: "update", eventId: prior.id, revision: prior.revision },
    },
  };
  assert.deepEqual(await saveInquiry(b.token, addOffer), { event_id: prior.id, replayed: false });
  assert((await saveInquiry(b.token, addOffer)).replayed);
  const matched = await getEvent(a.client, prior.id);
  assert(matched && matched.revision === 2 && matched.estimate_paise === 0);
  assert.equal(matched.packages.length, 2);
  const incomingVersion = matched.packages.find((pkg) => pkg.id === offered.option_id)?.versions[0];
  const retained = matched.packages.find((pkg) => pkg.id === matched.quotes?.current_option_id);
  assert(incomingVersion && retained && retained.id !== offered.option_id);
  assert.equal(incomingVersion.amount_paise, offered.amount_paise);
  assert.equal(matched.current_quote_version_id, retained.versions[0].id);
  assert.deepEqual(retained.versions.map((v) => v.amount_paise), [0]);
  assert.deepEqual(
    matched.history.map((row) => row.kind),
    ["created", "inquiry_added", "quote_edited"],
  );
  assert.equal(matched.history[2].actor_staff_id, b.staff.id);
  assert.deepEqual(matched.history[2].details, {
    revision: 2,
    source: "inquiry",
    version_ids: [incomingVersion.id],
    previous_version_id: null,
    current_version_id: retained.versions[0].id,
  });
}
