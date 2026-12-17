import assert from "node:assert/strict";
import sharp from "sharp";
import type { Client } from "pg";
import { bookingLinks } from "../src/utils/lib/crm/bookingLinks.server";
import { reopenInquiry } from "../src/utils/lib/crm/reopen.server";
import { markEventLost } from "../src/utils/lib/crm/outcomes.server";
import type { FixtureSession } from "./crm-integration";
import {
  bookingSnapshot,
  bookingStatus,
  list,
  nextStep,
  prepare,
  read,
  release,
} from "./crm-reservation-fixtures";
import { getEventWithHistory } from "./crm-record";
import { defaultFollowUp, newIntake, toInquiryCommand } from "../src/utils/lib/crm/intake";
import { newContact } from "../src/utils/lib/crm/contactDraft";
import { functionDraft } from "../src/utils/lib/crm/functions";
import { parseReading } from "../src/utils/lib/crm/scan";
import { startScannedIntake } from "../src/utils/lib/crm/scanIntake";
import { asStaff } from "../src/utils/lib/crm/events.server";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import type { MatchDecision } from "../src/utils/lib/crm/matching";
import {
  beginPhotos,
  listOriginals,
  preparePage,
  putPage,
  readOriginal,
} from "../src/utils/lib/crm/photos.server";

async function uploadForm(token: string) {
  const draft_id = await asStaff(token, beginPhotos);
  const photos = { draft_id, front: 2, back: 1 };
  for (const side of ["front", "back"] as const) {
    const bytes = await sharp({
      create: { width: 32, height: 48, channels: 3, background: side === "front" ? "#5544ab" : "#888888" },
    })
      .png()
      .toBuffer();
    const page = await preparePage(bytes);
    await asStaff(token, (tx) => putPage(tx, draft_id, side, photos[side], page));
  }
  return photos;
}

// Each pass uses a new two-sided form. Two relatives share a number, but
// only the additional contact should be reused on subsequent inquiries.
export async function verifyCorrections(db: Client, a: FixtureSession, b: FixtureSession) {
  assert(a.staff && b.staff);
  const read = (id: string) => getEventWithHistory(b.client, id);
  const originals = (id: string) => asStaff(b.token, (tx) => listOriginals(tx, id));
  const now = new Date("2027-01-01T07:00:00Z");
  let first = "";
  let relative = "";
  for (const path of ["new", "update", "separate"]) {
    let previous = first ? await read(first) : null;
    const priorForms = first ? await originals(first) : [];
    const photos = await uploadForm(a.token);
    const initial = newIntake(now, path === "update" ? b.staff.id : a.staff.id);
    const cell = (raw: string, uncertain = false) => ({ raw, uncertain, side: "front" });
    const reading = parseReading(
      {
        pages: { front: "read", back: "read" },
        inquiry: { received_on: cell(initial.received_on), channel: cell("call"), budget: cell("900", true) },
        contacts: [
          { full_name: cell("Caller " + path), phone: cell("9890102501") },
          { full_name: cell("Family planner"), phone: cell("98901025??", true) },
        ],
        functions: [
          {
            name: cell("Evening " + path),
            event_date: cell("2027-05-03"),
            stay_requested: cell("yes", true),
            guest_count: cell("0"),
            venues: cell("Annex"),
          },
          { name: cell("Lunch " + path), event_date: cell("2027-05-02"), stay_requested: cell("no") },
        ],
        prices: [{ amount: cell("500") }, { amount: cell("700") }],
        quote: {},
        next_steps: [],
        progress: [],
      },
      photos,
    );
    const draft = startScannedIntake(initial, reading, 0);
    const [caller, planner] = draft.contacts;
    const [evening] = draft.functions;
    assert.equal(planner.phone, "");
    assert.equal(draft.budget, "");
    assert.equal(draft.follow_ups[0].due_time, "");
    assert.equal(evening.choices.stay_requested, null);
    assert.equal(draft.quote, undefined);
    assert.equal(draft.functions[1].choices.stay_requested, "no");
    evening.choices.stay_requested = "yes";
    draft.bride_name = "Bride " + path;
    draft.progress_note = "Checked " + path;
    draft.budget = "0";
    draft.follow_ups = [
      {
        ...defaultFollowUp(now, b.staff.id, planner.key),
        due_time: "00:05",
        action: "send_quote",
        note: path,
      },
      { ...defaultFollowUp(now, a.staff.id, caller.key), due_time: "18:55", note: path },
    ];
    for (const invalid of ["", "123"]) {
      planner.phone = invalid;
      assert.throws(() => toInquiryCommand(draft), { code: "invalid_input" });
    }
    planner.phone = "+91 " + caller.phone;
    const found = await checkInquiry(a.token, draft.contacts);
    let match: MatchDecision | undefined;
    if (previous) {
      assert(found.people.some((p) => p.id === relative));
      match = {
        snapshot: found.snapshot,
        people: [
          { key: caller.key, kind: "new" },
          { key: planner.key, kind: "existing", personId: relative },
        ],
        event:
          path === "update"
            ? { kind: "update", eventId: first, revision: previous.revision }
            : { kind: "create" },
      };
    } else assert.equal(found.people.length, 0);

    const { draft_id } = photos;
    if (path === "separate") {
      assert(previous && match);
      // A colleague closes the event while the rep checks the family number.
      // Reject both the old decision and an update against a fresh closed match.
      const tryUpdate = (snapshot: string, revision: number) =>
        saveInquiry(a.token, {
          ...toInquiryCommand(draft),
          photos,
          match: { ...match, snapshot, event: { kind: "update", eventId: first, revision } },
        });
      await markEventLost(b.token, {
        event_id: first,
        revision: previous.revision,
        request_id: crypto.randomUUID(),
        quote_id: null,
        decision: "no_response",
        reason: null,
      });
      await assert.rejects(tryUpdate(found.snapshot, previous.revision), { code: "CR003" });
      previous = await read(first);
      assert(previous && previous.stage === "lost" && previous.loss?.kind === "no_response");
      const fresh = await checkInquiry(a.token, draft.contacts);
      assert.equal(fresh.events.find((event) => event.id === first)?.stage, "lost");
      await assert.rejects(tryUpdate(fresh.snapshot, previous.revision), { code: "CR003" });
      assert.deepEqual(await read(first), previous);
      assert.deepEqual(await originals(first), priorForms);
      match = { ...match, snapshot: fresh.snapshot };
    }
    const command = { ...toInquiryCommand(draft, match), photos };
    const save = () => saveInquiry(a.token, command);
    if (path === "update" && previous) {
      await assert.rejects(saveInquiry(a.token, { ...command, photos: { ...photos, front: 1 } }), {
        code: "invalid_input",
      });
      assert.deepEqual(await read(first), previous);
      assert.deepEqual(await originals(first), priorForms);
    }
    const [one, two] = await Promise.all([save(), save()]);
    assert.equal(one.event_id, two.event_id);
    assert.deepEqual([one.replayed, two.replayed].sort(), [false, true]);
    await assert.rejects(saveInquiry(a.token, { ...command, bride_name: "Changed" }), { code: "CR002" });
    const saved = await read(one.event_id);
    assert(saved);
    if (previous && path === "update") {
      assert.equal(saved.id, first);
      assert.equal(saved.owner_staff_id, previous.owner_staff_id);
      assert.equal(saved.form_number, previous.form_number);
      assert.equal(saved.revision, previous.revision + 1);
      const appended = saved.history.filter((h) => h.kind === "inquiry_added");
      assert.equal(appended.length, 1);
      const details = appended[0].details;
      assert(details && typeof details === "object" && "inquiry" in details);
      assert.deepEqual(details.inquiry, {
        bride_name: draft.bride_name,
        channel: draft.channel,
        received_on: draft.received_on,
      });
      for (const f of previous.follow_ups)
        assert.deepEqual(
          saved.follow_ups.find((item) => item.id === f.id),
          f,
        );
    } else {
      assert.notEqual(saved.id, first);
      assert.equal(saved.form_number, null);
      assert.equal(saved.bride_name, draft.bride_name);
      if (previous) {
        assert.deepEqual(await read(first), previous);
        assert.deepEqual(await originals(first), priorForms);
      }
    }
    assert.equal(saved.budget_paise, 0);
    const linked = saved.contacts.find((c) => c.person.full_name === planner.full_name)!;
    if (!first) {
      first = saved.id;
      relative = linked.person_id;
    }
    assert.equal(linked.person_id, relative);
    const calling = saved.contacts.find((c) => c.person.full_name === caller.full_name)!;
    assert.notEqual(calling.person_id, relative);
    const added = saved.follow_ups.filter((f) => f.note === path);
    assert.equal(added.length, 2);
    [linked, calling].forEach((recipient, index) => {
      const actual = added.find((f) => f.recipient_contact_id === recipient.id)!;
      const expected = command.follow_ups[index];
      assert.equal(actual.assignee_staff_id, expected.assignee_staff_id);
      assert.equal(actual.action, expected.action);
      assert.equal(Date.parse(actual.due_at), Date.parse(expected.due_at));
    });
    const savedEvening = saved.functions.find((f) => f.name === evening.name)!;
    assert(savedEvening.choices);
    assert.equal(savedEvening.choices.stay_requested, "yes");
    assert.equal(savedEvening.choices.dj, null);
    assert.equal(savedEvening.guest_count, 0);
    assert.deepEqual(savedEvening.choices.venues, ["Annex"]);
    assert.equal(
      saved.functions.find((f) => f.name === draft.functions[1].name)!.choices?.stay_requested,
      "no",
    );
    assert.equal(saved.quote, undefined);
    assert(saved.functions.every((f) => !("stays" in f)));
    const forms = await originals(saved.id);
    assert.equal(forms.length, path === "update" ? 2 : 1);
    assert.deepEqual(
      forms.find((f) => f.draft_id === draft_id),
      { draft_id, sides: ["front", "back"] },
    );
    for (const side of ["front", "back"] as const)
      assert.equal((await asStaff(b.token, (tx) => readOriginal(tx, draft_id, side))).version, photos[side]);
    assert.equal(saved.history.filter((h) => h.kind === "photos_attached").length, forms.length);
    assert.equal(
      saved.history.filter(
        (h) =>
          h.kind === "progress_note" &&
          h.details &&
          typeof h.details === "object" &&
          "body" in h.details &&
          h.details.body === draft.progress_note &&
          h.actor_staff_id === a.staff!.id,
      ).length,
      1,
    );
  }
  await verifyLinkedCorrection(db, a, b, "convert");
  await verifyLinkedCorrection(db, a, b, "reopen");
  console.log(
    "Corrected paper forms, shared family, closed match, two reminders, exact originals, rollback and replay passed",
  );
}

// These disposable reservations are independent of the four seeded bookings.
// A new inquiry must never inherit coverage just because a date matches.
async function verifyLinkedCorrection(
  db: Client,
  a: FixtureSession,
  b: FixtureSession,
  scenario: "convert" | "reopen",
) {
  assert(a.staff && b.staff);
  const now = new Date("2027-01-01T07:00:00Z");
  const reopening = scenario === "reopen";
  const phone = reopening ? "9890102524" : "9890102522";
  const original = newIntake(now, a.staff.id);
  original.channel = "call";
  Object.assign(original.contacts[0], { full_name: "Linked family", phone });
  if (reopening) {
    original.contacts.push({ ...newContact(), full_name: "Other relative", phone: "9890102526" });
  }
  const day = reopening ? "2034-05-15" : "2034-05-14";
  original.functions.push(
    ...["Reception", "Lunch"].map((name) => ({ ...functionDraft(), name, event_date: day })),
  );
  const { event_id } = await saveInquiry(a.token, toInquiryCommand(original));
  const current = () => read(b, event_id);
  const record = await current();
  const covered = record.functions[0].id;
  const first = await prepare(b, record, 0, {
    start_time: "10:00",
    end_time: "12:00",
    venues: ["Blue House"],
    guest_count: 40,
  });
  assert(!first.preview.converts);
  await bookingLinks(b.token, first.command);
  const partial = await current();
  const reservation = (await list(b, partial)).links[0].id;
  if (!reopening) await bookingStatus(b, reservation, "Confirmed");
  const coverage = await list(b, partial);
  assert.deepEqual(coverage.covered, [covered]);
  assert.equal(coverage.availability?.[covered]?.["Blue House"].kind, reopening ? "held_here" : "booked");
  const originalBooking = await bookingSnapshot(db, [reservation]);

  const draft = newIntake(now, a.staff.id);
  draft.channel = "call";
  Object.assign(draft.contacts[0], {
    full_name: "New caller",
    phone: reopening ? "9890102525" : "9890102523",
  });
  const family = { ...newContact(), full_name: "Linked family", phone: "" };
  draft.contacts.push(family);
  draft.follow_ups[0].recipient_key = family.key;
  const dinner = functionDraft();
  dinner.name = "Added dinner";
  dinner.event_date = day;
  dinner.start_time = "18:00";
  dinner.end_time = "21:00";
  dinner.guest_count = "60";
  dinner.choices.venues = ["Glass House"];
  draft.functions.push(dinner);
  assert.throws(() => toInquiryCommand(draft), { code: "invalid_input" });
  family.phone = phone;
  const primary = record.contacts.find((c) => c.is_primary)!;
  const decision = async (revision: number) => {
    const matches = await checkInquiry(a.token, draft.contacts);
    const personId = primary.person_id;
    assert(matches.people.some((p) => p.id === personId));
    return {
      snapshot: matches.snapshot,
      people: [
        { kind: "new", key: draft.contacts[0].key },
        { kind: "existing", key: family.key, personId },
      ],
      event: { kind: "update", eventId: event_id, revision },
    } satisfies MatchDecision;
  };
  const command = {
    ...toInquiryCommand(draft, await decision(partial.revision)),
    photos: await uploadForm(a.token),
  };
  if (reopening) {
    // The same open stage and phone after a loss do not revive a prior decision.
    const loss = await markEventLost(b.token, {
      event_id,
      revision: partial.revision,
      request_id: crypto.randomUUID(),
      quote_id: null,
      decision: "no_response",
      reason: null,
    });
    const lost = await current();
    const relative = lost.contacts.find((c) => !c.is_primary)!;
    await reopenInquiry(b.token, {
      event_id,
      revision: lost.revision,
      loss_id: loss.id,
      request_id: crypto.randomUUID(),
      owner_staff_id: b.staff.id,
      item: {
        action: "call",
        recipient_contact_id: relative.id,
        assignee_staff_id: b.staff.id,
        due_at: "2027-02-01T11:30:00+05:30",
        note: "Fresh action",
      },
    });
    const reopened = await current();
    const active = reopened.follow_ups.filter((f) => !f.completed_at);
    assert.equal(active.length, 1);
    assert.equal(active[0].recipient_contact_id, relative.id);
    assert.equal(active[0].assignee_staff_id, b.staff.id);
    assert.equal(reopened.owner_staff_id, b.staff.id);
    await assert.rejects(saveInquiry(a.token, command), { code: "CR003" });
    assert.deepEqual(await current(), reopened);
    assert.deepEqual(await asStaff(b.token, (tx) => listOriginals(tx, event_id)), []);

    const confirmed = { ...command, match: await decision(reopened.revision) };
    assert.equal((await saveInquiry(a.token, confirmed)).event_id, event_id);
    assert((await saveInquiry(a.token, confirmed)).replayed);
    const saved = await current();
    assert.equal(saved.owner_staff_id, b.staff.id);
    assert.equal(saved.functions.length, 3);
    assert.deepEqual((await list(b, saved)).links, coverage.links);
    assert.equal(coverage.links[0].booking?.status, "preconfirmed");
    assert.deepEqual(await bookingSnapshot(db, [reservation]), originalBooking);
    assert.deepEqual(
      saved.follow_ups.filter((f) => f.completed_at),
      lost.follow_ups,
    );
    const open = saved.follow_ups.filter((f) => !f.completed_at);
    assert.equal(open.length, 2);
    assert.deepEqual(
      open.find((f) => f.id === active[0].id),
      active[0],
    );
    const added = open.find((f) => f.id !== active[0].id)!;
    assert.equal(added.recipient_contact_id, primary.id);
    assert.equal(added.assignee_staff_id, a.staff.id);
    assert.equal(Date.parse(added.due_at), Date.parse(command.follow_ups[0].due_at));
    assert.deepEqual(await asStaff(b.token, (tx) => listOriginals(tx, event_id)), [
      { draft_id: command.photos.draft_id, sides: ["front", "back"] },
    ]);
    console.log("Reopened correction rejected stale match and preserved owner, fresh action and hold");
    return;
  }
  assert.equal((await saveInquiry(a.token, command)).event_id, event_id);
  const appended = await current();
  assert.equal(appended.stage, "new_inquiry");
  assert.equal(appended.functions.length, 3);
  assert.deepEqual((await list(b, appended)).links, coverage.links);
  assert.deepEqual(await bookingSnapshot(db, [reservation]), originalBooking);
  assert.equal(appended.follow_ups.length, 2);
  assert(
    appended.follow_ups.every((f) => !f.completed_at && f.recipient_contact_id === record.contacts[0].id),
  );
  const pending = {
    ...command,
    request_id: crypto.randomUUID(),
    match: await decision(appended.revision),
    photos: await uploadForm(a.token),
  };
  const lunch = await prepare(b, appended, 1, {
    start_time: "12:00",
    end_time: "15:00",
    venues: ["Glass House"],
    guest_count: 50,
  });
  assert(!lunch.preview.converts);
  await bookingLinks(b.token, lunch.command);
  const remaining = await current();
  const addedIndex = remaining.functions.findIndex((f) => f.name === dinner.name);
  assert(addedIndex >= 0);
  const addedId = remaining.functions[addedIndex].id;
  const openCoverage = await list(b, remaining);
  assert.equal(openCoverage.availability?.[addedId]?.["Glass House"].kind, "available");
  const final = await prepare(b, remaining, addedIndex);
  assert(final.preview.converts);
  await bookingLinks(b.token, final.command);
  const closed = await current();
  assert.equal(closed.stage, "converted");
  const complete = await list(b, closed);
  assert.equal(complete.covered.length, 3);
  assert(closed.follow_ups.every((f) => f.closed_by_event && f.completed_at));
  await assert.rejects(saveInquiry(a.token, pending), { code: "CR003" });
  const fresh = await decision(closed.revision);
  await assert.rejects(saveInquiry(a.token, { ...pending, match: fresh }), { code: "CR003" });
  assert((await saveInquiry(a.token, command)).replayed);
  const separate = await saveInquiry(a.token, {
    ...pending,
    match: { ...fresh, event: { kind: "create" } },
  });
  assert.notEqual(separate.event_id, event_id);
  assert.deepEqual(await current(), closed);
  assert.deepEqual(await list(b, closed), complete);
  for (const [id, photos] of [
    [event_id, command.photos],
    [separate.event_id, pending.photos],
  ] as const) {
    assert.deepEqual(await asStaff(b.token, (tx) => listOriginals(tx, id)), [
      { draft_id: photos.draft_id, sides: ["front", "back"] },
    ]);
  }

  // The corrected intake added this function. Releasing its hold must leave
  // both earlier reservations intact and never revive the closed reminders.
  const siblings = openCoverage.links.map((link) => link.id);
  const beforeRelease = await bookingSnapshot(db, siblings);
  const last = await release(b, closed, addedIndex);
  assert(last.preview.reopens);
  const reopen = nextStep(b, closed);
  reopen.item.recipient_contact_id = primary.id;
  reopen.item.note = "Replace dinner hold";
  const consent = { ...last.command, reopen };
  await bookingLinks(b.token, consent);
  assert.deepEqual(await bookingLinks(b.token, consent), { revision: closed.revision + 1, replayed: true });
  const opened = await current();
  assert.equal(opened.stage, "new_inquiry");
  assert.equal(opened.owner_staff_id, b.staff.id);
  assert.deepEqual(opened.functions, closed.functions);
  assert.deepEqual(
    opened.follow_ups.filter((f) => f.closed_by_event),
    closed.follow_ups,
  );
  const open = opened.follow_ups.filter((f) => !f.completed_at);
  assert.equal(open.length, 1);
  assert.equal(open[0].recipient_contact_id, primary.id);
  assert.equal(open[0].assignee_staff_id, b.staff.id);
  assert.equal(open[0].note, reopen.item.note);
  const released = await list(b, opened);
  assert.deepEqual(released.covered, openCoverage.covered);
  assert.equal(released.links.find((link) => link.functions.includes(addedId))?.booking?.status, "inquiry");
  assert.equal(released.availability?.[addedId]?.["Glass House"].kind, "available");
  assert.deepEqual(await bookingSnapshot(db, siblings), beforeRelease);
  assert((await saveInquiry(a.token, command)).replayed);
  assert.deepEqual(await current(), opened);
  assert.deepEqual(await asStaff(b.token, (tx) => listOriginals(tx, event_id)), [
    { draft_id: command.photos.draft_id, sides: ["front", "back"] },
  ]);
  console.log(
    "Corrected contact, partial holds, conversion, stale append, separate originals and release passed",
  );
}
