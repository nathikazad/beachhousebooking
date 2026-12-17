import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { functionDraft } from "../src/utils/lib/crm/functions";
import { newIntake, toInquiryCommand } from "../src/utils/lib/crm/intake";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import { readHistory } from "../src/utils/lib/crm/progress";
import { getEventWithHistory } from "./crm-record";

type Session = { client: SupabaseClient; token: string };

export async function verifyManualInquiry(rep: Session, colleague: Session, outsider: Session, staffId: string) {
  function draft(bride_name: string, form_number: string) {
    const value = newIntake(new Date("2026-12-17T05:00Z"), staffId);
    Object.assign(value.contacts[0], { full_name: "Manual caller", phone: "9876536036" });
    value.functions.push({ ...functionDraft(), name: "Reception" });
    return { ...value, bride_name, form_number };
  }
  const first = toInquiryCommand(draft("  மீரா  ", "  0007/A-26  "));
  const saved = await saveInquiry(rep.token, first);
  assert.deepEqual(await saveInquiry(rep.token, first), { ...saved, replayed: true });
  const original = await getEventWithHistory(colleague.client, saved.event_id);
  assert(original);
  assert.equal(original.bride_name, "மீரா");
  assert.equal(original.form_number, "0007/A-26");
  assert.equal(original.contacts.length, 1);
  const person = original.contacts[0].person;

  async function linked(value: ReturnType<typeof draft>, update: boolean) {
    const { key, phone } = value.contacts[0];
    const full_name = "Different spelling";
    value.contacts[0].full_name = full_name;
    const matches = await checkInquiry(colleague.token, [{ key, phone, full_name }]);
    assert.deepEqual(matches.people.map((p) => p.id), [person.id]);
    assert.equal(matches.events.length, update ? 2 : 1);
    return toInquiryCommand(value, {
      snapshot: matches.snapshot,
      people: [{ key, kind: "existing", personId: person.id }],
      event: update
        ? { kind: "update", eventId: original!.id, revision: original!.revision }
        : { kind: "create" },
    });
  }

  const other = await saveInquiry(colleague.token, await linked(draft("Nila", "0008"), false));
  assert.notEqual(other.event_id, original.id);
  const separate = await getEventWithHistory(rep.client, other.event_id);
  assert(separate);
  assert.equal(separate.bride_name, "Nila");
  assert.equal(separate.form_number, "0008");
  assert.deepEqual(separate.contacts[0].person, person);

  const incoming = await linked(draft("Riya", "0009-B"), true);
  await assert.rejects(saveInquiry(outsider.token, incoming), { code: "42501" });
  const added = await saveInquiry(colleague.token, incoming);
  assert.deepEqual(added, { event_id: original.id, replayed: false });
  assert.deepEqual(await saveInquiry(colleague.token, incoming), { ...added, replayed: true });
  for (const change of [{ bride_name: "Changed" }, { form_number: "Changed" }]) {
    await assert.rejects(saveInquiry(colleague.token, { ...incoming, ...change }), { code: "CR002" });
  }
  const updated = await getEventWithHistory(rep.client, original.id);
  assert(updated);
  assert.equal(updated.bride_name, original.bride_name);
  assert.equal(updated.form_number, original.form_number);
  assert.deepEqual(updated.contacts, original.contacts);
  const additions = updated.history.filter((row) => row.kind === "inquiry_added");
  assert.equal(additions.length, 1);
  assert.deepEqual((additions[0].details as { inquiry: unknown }).inquiry, {
    received_on: incoming.received_on,
    channel: incoming.channel,
    bride_name: "Riya",
    form_number: "0009-B",
  });
  assert.deepEqual(await getEventWithHistory(rep.client, separate.id), separate);
  assert.equal(await getEventWithHistory(outsider.client, original.id), null);
  assert.deepEqual(await readHistory(outsider.client, original.id), []);
  console.log("Manual inquiry details, separate event, update history, access and replay passed");
}
