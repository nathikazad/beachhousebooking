import assert from "node:assert/strict";
import sharp from "sharp";
import { markEventLost } from "../src/utils/lib/crm/outcomes.server";
import type { FixtureSession } from "./crm-integration";
import { getEventWithHistory } from "./crm-record";
import { defaultFollowUp, newIntake, toInquiryCommand } from "../src/utils/lib/crm/intake";
import { newContact } from "../src/utils/lib/crm/contactDraft";
import { functionDraft } from "../src/utils/lib/crm/functions";
import { stayDraft } from "../src/utils/lib/crm/stays";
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

// Each pass uses a new two-sided form. Two relatives share a number, but
// only the additional contact should be reused on subsequent inquiries.
export async function verifyCorrections(a: FixtureSession, b: FixtureSession) {
  assert(a.staff && b.staff);
  const read = (id: string) => getEventWithHistory(b.client, id);
  const originals = (id: string) => asStaff(b.token, (tx) => listOriginals(tx, id));
  const now = new Date("2027-01-01T07:00:00Z");
  let first = "";
  let relative = "";
  for (const path of ["new", "update", "separate"]) {
    let previous = first ? await read(first) : null;
    const priorForms = first ? await originals(first) : [];
    const draft = newIntake(now, path === "update" ? b.staff.id : a.staff.id);
    draft.form_number = "Test " + path;
    draft.bride_name = "Bride " + path;
    draft.progress_note = "Checked " + path;
    draft.budget = "0";
    const caller = draft.contacts[0];
    caller.full_name = "Caller " + path;
    caller.phone = "9890102501";
    const planner = { ...newContact(), full_name: "Family planner", phone: "" };
    draft.contacts.push(planner);
    const evening = { ...functionDraft(), name: "Evening " + path, event_date: "2027-05-03" };
    evening.choices.stay_requested = "yes";
    evening.stays = [{ ...stayDraft(), property: "Annex", guest_count: "0", notes: path }];
    draft.functions.push(evening, { ...functionDraft(), name: "Lunch " + path, event_date: "2027-05-02" });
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

    const draft_id = await asStaff(a.token, beginPhotos);
    const photos = { draft_id, front: 2, back: 1 };
    for (const side of ["front", "back"] as const) {
      const bytes = await sharp({
        create: { width: 32, height: 48, channels: 3, background: side === "front" ? "#5544ab" : "#888888" },
      })
        .png()
        .toBuffer();
      const page = await preparePage(bytes);
      await asStaff(a.token, (tx) => putPage(tx, draft_id, side, photos[side], page));
    }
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
    assert.notEqual(one.replayed, two.replayed);
    await assert.rejects(saveInquiry(a.token, { ...command, form_number: "Changed" }), { code: "CR002" });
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
        form_number: draft.form_number,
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
      assert.equal(saved.form_number, draft.form_number);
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
    const stays = saved.functions.find((f) => f.name === evening.name)!.stays;
    assert.equal(stays.length, 1);
    assert.equal(stays[0].property, "Annex");
    assert.equal(stays[0].guest_count, 0);
    assert.equal(saved.functions.find((f) => f.name === draft.functions[1].name)!.stays.length, 0);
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
  console.log(
    "Corrected paper forms, shared family, closed match, two reminders, exact originals, rollback and replay passed",
  );
}
