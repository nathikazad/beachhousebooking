import sharp from "sharp";
import { beginPhotos, preparePage, putPage, listOriginals } from "../src/utils/lib/crm/photos.server";
import assert from "node:assert/strict";
import type { Client } from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { createEvent, seedLegacyQuote, plainQuote } from "./crm-legacy-fixture";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { readCurrentOffer, saveQuote } from "../src/utils/lib/crm/quotes.server";
import { offerSnapshot } from "../src/utils/lib/crm/quotes";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { matchContacts } from "../src/utils/lib/crm/matching";
import { parseMatches } from "../src/components/crm/intake/parseMatches";
import { pricingPayload } from "../src/components/crm/pricing/save";
import quotesApi from "../src/pages/api/crm/events/quotes";
import pricingApi from "../src/pages/api/crm/events/pricing";
import matchesApi from "../src/pages/api/crm/matches";
import eventsApi from "../src/pages/api/crm/events";
import { post } from "./crm-matching";
import { getEventWithHistory as getEvent } from "./crm-record";
import type { CrmRows } from "../src/utils/lib/crm/database.types";
import { functionChoices, type FunctionChoices } from "../src/utils/lib/crm/functionChoices";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";

type Session = { client: SupabaseClient; token: string; staff: CrmRows["crm_staff"] | null };

export async function quoteIntegration(db: Client, a: Session, b: Session, outsider: Session) {
  assert(a.staff && b.staff);
  const finances = async () =>
    (
      await db.query(`select
    (select jsonb_agg(p order by p.id) from public.booking_payments p) as payments,
    (select jsonb_agg(d order by d.booking_id) from public.booking_security_deposits d) as deposits`)
    ).rows;
  const before = await finances();
  const input: CreateEvent = {
    request_id: crypto.randomUUID(),
    owner_staff_id: a.staff.id,
    received_on: "2026-12-17",
    channel: "call",
    contacts: [{ key: "q", full_name: "Quote Sample", phone: "9850001111", is_primary: true }],
    functions: [{ name: "Lunch" }, { name: "Wedding" }],
    budget_paise: null,
    notes: "Private",
  };
  const { event_id: eventId } = await saveInquiry(a.token, input);
  const read = async () => {
    const event = await getEvent(b.client, eventId);
    assert(event);
    return event;
  };
  const timeline = async () =>
    (await listTimeline(a.client, input.owner_staff_id)).find((row) => row.id === eventId);
  const initial = await read();
  assert.deepEqual(initial.quotes, []);
  assert.deepEqual(initial.previous_quotes, []);
  assert.equal(initial.budget_paise, null);
  assert.equal((await timeline())?.quoteCount, 0);
  const command = (revision: number, title: string, amount_paise: number, notes: string | null = null) => ({
    eventId,
    revision,
    request_id: crypto.randomUUID(),
    previous_version_id: null,
    title,
    amount_paise,
    notes,
  });
  const first = command(1, "Blue House + Villa Armati + DJ", 35000000);
  const postQuote = (body: unknown) => post(quotesApi, a.token, body);
  for (const change of [
    { title: "" },
    { title: "  " },
    { title: null },
    { amount_paise: -1 },
    { amount_paise: 0.5 },
    { amount_paise: Number.MAX_SAFE_INTEGER + 1 },
    { notes: 1 },
    { previous_version_id: "invalid" },
    { request_id: undefined },
    { budget_paise: 12 },
    { gst: "extra" },
    { stage: "quote_sent" },
  ])
    assert.equal((await postQuote({ ...first, ...change })).status, 400);
  assert.equal((await post(quotesApi, outsider.token, first)).status, 403);
  const budget = pricingPayload({ eventId, revision: 1, budget_paise: 500 });
  for (const old of [
    { quote: plainQuote(1) },
    { quotes: [] },
    { estimate_paise: 1 },
    { confirm_quote: true },
  ]) {
    assert.equal((await post(pricingApi, a.token, { ...budget, ...old })).status, 400);
  }
  assert.deepEqual(await read(), initial);

  // A failed history write must roll back the new price, receipt and event revision.
  await db.query(`alter table crm_event_history add constraint test_quote_history_fail
    check(kind <> 'quote_edited' or event_id <> '${eventId}') not valid`);
  try {
    await assert.rejects(saveQuote(a.token, first), { code: "23514" });
  } finally {
    await db.query("alter table crm_event_history drop constraint test_quote_history_fail");
  }
  assert.deepEqual(await read(), initial);
  const [saved, retry] = await Promise.all([saveQuote(a.token, first), saveQuote(a.token, first)]);
  assert.equal(saved.versionId, retry.versionId);
  assert.notEqual(saved.replayed, retry.replayed);
  assert.equal(saved.revision, 2);
  const second = command(2, "Blue House + DJ", 30000000, "Private: no villa");
  const middle = await saveQuote(a.token, second);
  const last = await saveQuote(b.token, command(3, "Blue House only", 27500000, "No DJ"));
  const record = await read();
  assert.deepEqual(
    record.quotes.map((q) => [q.title, q.amount_paise, q.notes, q.actor_staff_id]),
    [
      [first.title, 35000000, null, a.staff.id],
      [second.title, 30000000, "Private: no villa", a.staff.id],
      ["Blue House only", 27500000, "No DJ", b.staff.id],
    ],
  );
  assert.equal(record.revision, 4);
  assert.equal(record.owner_staff_id, initial.owner_staff_id);
  assert.equal(record.budget_paise, null);
  assert.equal(record.notes, input.notes);
  assert.deepEqual(record.functions, initial.functions);
  assert.deepEqual(record.contacts, initial.contacts);
  assert.deepEqual(record.follow_ups, initial.follow_ups);
  assert.equal(record.stage, "new_inquiry");
  assert.equal(record.sentPrice, undefined);
  assert.equal(record.current_quote_version_id, null);
  assert.equal(record.estimate_paise, null);
  assert.deepEqual(
    record.history.map((h) => h.kind),
    ["created", "quote_edited", "quote_edited", "quote_edited"],
  );
  assert.doesNotMatch(JSON.stringify(record.history), /Private: no villa|No DJ/);
  assert.deepEqual(await getEvent(a.client, eventId), record);
  assert.deepEqual(await saveInquiry(a.token, input), { event_id: eventId, replayed: true });
  const summary = await timeline();
  assert.equal(summary?.quoteCount, 3);
  assert.doesNotMatch(JSON.stringify(summary), /estimatePaise|amount_paise|Private|No DJ/);
  assert.deepEqual((await outsider.client.from("crm_quote_versions").select("*")).data, []);
  await assert.rejects(
    asStaff(outsider.token, (tx) => readCurrentOffer(tx, eventId, saved.versionId)),
    { code: "42501" },
  );
  const direct = a.client.from("crm_quote_versions");
  assert.equal((await direct.insert({ event_id: eventId, amount_paise: 1 })).error?.code, "42501");
  assert.equal(
    (await direct.update({ notes: "overwritten" }).eq("id", middle.versionId)).error?.code,
    "42501",
  );
  for (const op of ["delete from crm_quote_versions", "update crm_quote_versions set amount_paise=1"]) {
    await assert.rejects(db.query(op + " where id=$1", [saved.versionId]), { code: "23514" });
  }
  // An old server may still be running. Its single-price edit must roll back.
  await assert.rejects(
    asStaff(a.token, (tx) =>
      tx.query("select crm_private.save_event_pricing($1,4,$2)", [
        eventId,
        { budget_paise: 100, quote: plainQuote(1) },
      ]),
    ),
    { code: "CR003" },
  );
  assert.deepEqual(await read(), record);

  // Explicitly record the middle offer. Neither the last nor the cheapest is a default.
  const target = { eventId, revision: 4, versionId: middle.versionId };
  assert.throws(() => recordSentQuote(b.token, { mode: "preview", eventId, revision: 4 }), {
    code: "invalid_input",
  });
  const preview = await recordSentQuote(b.token, { ...target, mode: "preview" });
  assert(preview.kind === "preview");
  assert.deepEqual(preview.terms, [{ label: "Title", value: second.title }]);
  assert.doesNotMatch(JSON.stringify(preview), /Private/);
  const confirm = {
    ...target,
    mode: "confirm",
    fingerprint: preview.fingerprint,
    request_id: crypto.randomUUID(),
  };
  await assert.rejects(recordSentQuote(b.token, { ...confirm, versionId: last.versionId }), {
    code: "CR003",
  });
  const sentReceipt = await recordSentQuote(b.token, confirm);
  const sent = await read();
  assert.equal(sent.stage, "quote_sent");
  assert.deepEqual(
    (sent.history.at(-1)?.details as { snapshot: unknown }).snapshot,
    offerSnapshot(record.quotes[1]),
  );
  assert.equal(sent.sentPrice?.amount_paise, second.amount_paise);
  assert.doesNotMatch(JSON.stringify(sent.history.at(-1)), /Private/);

  // Both staff correct the same row. Only the winning correction may replace it.
  const correction = {
    ...command(5, "Venue and DJ", 30000005, "Staff only"),
    previous_version_id: middle.versionId,
  };
  const competing = await Promise.allSettled([a, b].map(({ token }) => saveQuote(token, correction)));
  assert.equal(competing.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(competing.find((r) => r.status === "rejected")?.reason.code, "CR003");
  const corrected = await read();
  const oldCheck = { mode: "preview", revision: 6, eventId, retry_id: confirm.request_id };
  assert.deepEqual(await recordSentQuote(b.token, oldCheck), { ...sentReceipt, replayed: true });
  assert.deepEqual(await recordSentQuote(a.token, oldCheck), { kind: "missing" });
  const revised = corrected.quotes[1];
  assert.equal(revised.previous_version_id, middle.versionId);
  assert.equal(revised.amount_paise, correction.amount_paise);
  assert.equal(revised.notes, correction.notes);
  assert.deepEqual(corrected.previous_quotes, [record.quotes[1]]);
  assert.deepEqual(corrected.quotes, [record.quotes[0], revised, record.quotes[2]]);
  assert.deepEqual(corrected.sentPrice, sent.sentPrice);
  assert.deepEqual(corrected.history.at(-2), sent.history.at(-1));
  assert.deepEqual(await postQuote(second), { status: 200, body: { ...middle, replayed: true } });
  for (const change of [
    { amount_paise: 1 },
    { notes: null },
    { title: "Other" },
    { revision: 6 },
    { previous_version_id: saved.versionId },
  ])
    await assert.rejects(saveQuote(a.token, { ...second, ...change }), { code: "CR002" });
  assert.deepEqual(await postQuote({ ...correction, revision: 6, request_id: crypto.randomUUID() }), {
    status: 409,
    body: { kind: "stale" },
  });
  assert.deepEqual(await recordSentQuote(b.token, { ...target, mode: "preview", revision: 6 }), {
    kind: "missing",
  });
  assert.deepEqual(await recordSentQuote(b.token, confirm), { ...sentReceipt, replayed: true });
  await assert.rejects(recordSentQuote(b.token, { ...confirm, versionId: revised.id }), { code: "CR003" });
  assert.deepEqual(await read(), corrected);
  const noteOnly = {
    ...correction,
    request_id: crypto.randomUUID(),
    revision: 6,
    notes: null,
    previous_version_id: revised.id,
  };
  assert.equal((await postQuote(noteOnly)).status, 200);
  const final = await read();
  assert.equal(final.quotes[1].notes, null);
  assert.deepEqual(final.previous_quotes, [revised, record.quotes[1]]);
  assert.equal((await timeline())?.quoteCount, 3);
  assert.deepEqual(final.functions, initial.functions);
  assert.equal(final.stage, "quote_sent");
  assert.deepEqual(final.sentPrice, sent.sentPrice);
  assert.doesNotMatch(JSON.stringify(final.history), /Staff only|Private: no villa/);

  // A separate request at the same price still creates a distinct offer.
  const equal = await saveQuote(a.token, command(final.revision, "Evening alternative", first.amount_paise));
  const offers = (await read()).quotes;
  assert.deepEqual(offers.slice(0, 3), final.quotes);
  assert.equal(offers[3].id, equal.versionId);
  assert.notEqual(equal.versionId, saved.versionId);

  // A failed photo cannot append a function or change a quote.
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
  };
  const manual = await saveInquiry(a.token, incoming);
  await assert.rejects(
    saveQuote(a.token, {
      ...command(1, "Cross-event correction", 1),
      eventId: manual.event_id,
      previous_version_id: saved.versionId,
    }),
    { code: "CR003" },
  );
  await saveQuote(a.token, { ...command(1, "Dinner", 500, "Confidential"), eventId: manual.event_id });
  const existing = await getEvent(a.client, manual.event_id);
  assert(existing && existing.quotes.length === 1);
  assert.deepEqual(functionChoices(existing.functions[0].choices), dinner);
  const match = await checkInquiry(b.token, incoming.contacts);
  assert.equal(Reflect.get(match.events[0], "quote_state"), "empty");
  const update = {
    ...incoming,
    photos: await photo(b.token),
    functions: [{ name: "Reception", choices: outside, guest_count: 8 }],
    request_id: crypto.randomUUID(),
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
  for (const retired of [
    { quote: plainQuote(1) },
    { quotes: [] },
    { estimate_paise: 1 },
    { match: { ...update.match, event: { ...update.match.event, keep_quote: true } } },
  ])
    assert.equal((await post(eventsApi, b.token, { ...update, ...retired })).status, 400);
  await saveInquiry(b.token, update);
  assert((await saveInquiry(b.token, update)).replayed);
  const combined = await getEvent(a.client, existing.id);
  assert(combined);
  assert.deepEqual(combined.quotes, existing.quotes);
  assert.deepEqual(combined.previous_quotes, []);
  assert.deepEqual(
    combined.functions.map((row) => functionChoices(row.choices)),
    [dinner, outside],
  );
  assert.deepEqual(
    combined.functions.map((f) => f.guest_count),
    [15, 8],
  );
  const originalEntries = existing.history.filter((row) => row.kind === "quote_edited");
  assert.equal(originalEntries.length, 1);
  assert.deepEqual(combined.history.filter((row) => row.kind === "quote_edited"), originalEntries);
  assert.doesNotMatch(JSON.stringify(combined.history), /Confidential|revision_note|quote_options/);
  const forms = await asStaff(a.token, (tx) => listOriginals(tx, existing.id));
  assert.deepEqual(
    forms.map((form) => form.draft_id),
    [update.photos.draft_id, incoming.photos.draft_id],
  );
  for (const form of forms) assert(!JSON.stringify(combined.history).includes(form.draft_id));
  await verifyLegacy(db, a, input, saved.versionId);
  assert.deepEqual(await finances(), before);
  console.log(
    "Independent quotes, correction races, exact sends, matched photos, legacy records and Booking finances passed",
  );
}

async function verifyLegacy(db: Client, rep: Session, base: CreateEvent, foreignVersion: string) {
  assert(rep.staff);
  const contacts = [{ key: "q", full_name: "Legacy", phone: "9850001139", is_primary: true }];
  const draft = { ...base, contacts, request_id: crypto.randomUUID() };
  const { event_id: eventId } = await createEvent(rep.token, draft);
  await assert.rejects(
    db.query("update crm_events set current_quote_version_id=$1, estimate_paise=$2 where id=$3", [
      foreignVersion,
      35000000,
      eventId,
    ]),
    { code: "23503" },
  );
  const original = {
    ...plainQuote(0),
    gst: "included" as const,
    inclusions: "Valet",
    deposit_paise: 0,
    revision_note: "Private",
  };
  await seedLegacyQuote(rep.token, eventId, original);
  const read = () => getEvent(rep.client, eventId);
  const legacy = await read();
  assert(legacy && legacy.quotes.length === 1);
  const versionId = legacy.quotes[0].id;
  assert.deepEqual(
    await asStaff(rep.token, (tx) => readCurrentOffer(tx, eventId, versionId)),
    { id: versionId, title: null, amount_paise: 0, gst: "included", inclusions: "Valet", deposit_paise: 0 },
  );

  // A page of newer historical prices cannot displace the explicit legacy pointer.
  await db.query(
    `insert into crm_quote_versions(event_id,amount_paise,actor_staff_id,created_at)
       select $1::uuid,n,$2::uuid,now()+interval '1 day' from generate_series(1,1001) n`,
    [eventId, rep.staff.id],
  );
  const long = await read();
  assert(long && long.previous_quotes.length === 1001);
  assert.equal(new Set(long.previous_quotes.map((row) => row.id)).size, 1001);
  assert.deepEqual(long.quotes, legacy.quotes);

  // Recreate an unresolved legacy import. No current offer can be inferred.
  await db.query(
    "update crm_events set estimate_paise=null,current_quote_version_id=null,quote_needs_review=true where id=$1",
    [eventId],
  );
  const unresolved = await read();
  assert(unresolved?.quote_needs_review && !unresolved.quotes.length);
  assert.equal(unresolved.previous_quotes.length, 1002);
  const timeline = async () =>
    (await listTimeline(rep.client, base.owner_staff_id)).find((item) => item.id === eventId);
  const row = await timeline();
  assert(row?.quoteNeedsReview && row.quoteCount === 0);
  assert.deepEqual(await recordSentQuote(rep.token, { mode: "preview", eventId, versionId, revision: 1 }), {
    kind: "missing",
  });
  const fresh = {
    eventId,
    revision: 1,
    title: "New offer",
    amount_paise: 0,
    notes: null,
    request_id: crypto.randomUUID(),
    previous_version_id: null,
  };
  await assert.rejects(saveQuote(rep.token, { ...fresh, previous_version_id: versionId }), { code: "CR003" });

  const normalized = matchContacts(contacts);
  const lookup = await post(matchesApi, rep.token, normalized);
  assert.equal(lookup.status, 200);
  const review = parseMatches(lookup.body, normalized);
  assert.equal(Reflect.get(review.events[0], "quote_state"), "unresolved");
  const incoming = {
    ...draft,
    request_id: crypto.randomUUID(),
    functions: [{ name: "Evening" }],
    match: {
      snapshot: review.snapshot,
      people: [{ key: "q", kind: "existing", personId: review.people[0].id }],
      event: { kind: "update", eventId, revision: 1 },
    },
  };
  assert.deepEqual(await post(eventsApi, rep.token, incoming), {
    status: 200,
    body: { event_id: eventId, replayed: false },
  });
  const appended = await read();
  assert(appended?.quote_needs_review && !appended.quotes.length);
  assert.equal(appended.functions.length, 3);
  assert.deepEqual(appended.previous_quotes, unresolved.previous_quotes);

  const budget = { eventId, revision: 2, budget_paise: 500 };
  assert.deepEqual(await post(pricingApi, rep.token, pricingPayload(budget)), {
    status: 200,
    body: { revision: 3 },
  });
  const added = await saveQuote(rep.token, { ...fresh, revision: 3 });
  const after = await read();
  assert(after?.quote_needs_review);
  assert.deepEqual(
    after.quotes.map((q) => q.id),
    [added.versionId],
  );
  assert.deepEqual(after.previous_quotes, unresolved.previous_quotes);
  assert.equal(after.budget_paise, 500);
  assert.equal(after.stage, "new_inquiry");
  assert.equal((await timeline())?.quoteCount, 1);
  assert.deepEqual(await post(eventsApi, rep.token, incoming), {
    status: 200,
    body: { event_id: eventId, replayed: true },
  });
}
