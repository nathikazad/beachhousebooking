import { getEventWithHistory as getEvent } from "./crm-record";
import { functionDraft } from "../src/utils/lib/crm/functions";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { saveInquiry } from "../src/utils/lib/crm/matching.server";
import { findPeopleByPhone } from "../src/utils/lib/crm/reads";
import { defaultFollowUp, newIntake, toInquiryCommand } from "../src/utils/lib/crm/intake";

// Used only by the disposable local integration suite. Return the ID so later
// journeys can reopen a real event without copying the draft or seeding rows.
export async function createSampleCall(client: SupabaseClient, token: string, owner: string, other: string) {
  const now = new Date("2026-12-17T18:35:00Z");
  const draft = newIntake(now, owner);
  draft.channel = "call";
  Object.assign(draft.contacts[0], {
    full_name: "Sample Caller",
    phone: "09876543211",
    relationship: "Parent",
  });
  draft.referral_source = "Friend";
  draft.budget = "0";
  draft.functions.push({ ...functionDraft(), name: "Reception", guest_count: "0" });
  draft.follow_ups.push({
    ...defaultFollowUp(now, other, draft.contacts[0].key),
    action: "send_quote",
    due_time: "00:05",
  });
  const command = toInquiryCommand(draft);
  const results = await Promise.all([saveInquiry(token, command), saveInquiry(token, command)]);
  const id = results[0].event_id;
  assert.equal(results[1].event_id, id);
  assert.equal(results.filter((r) => r.replayed).length, 1);
  const event = await getEvent(client, id);
  assert(event);
  assert.equal(event.history.length, 1);
  assert.equal(event.contacts.length, 1);
  assert.equal(event.contacts[0].is_primary, true);
  assert.equal(event.contacts[0].person.phone_e164, "+919876543211");
  assert.equal((await findPeopleByPhone(client, draft.contacts[0].phone)).length, 1);
  assert.equal(event.owner_staff_id, owner);
  assert.equal(event.received_on, "2026-12-18");
  assert.equal(event.budget_paise, 0);
  assert.equal(event.functions.length, 1);
  assert.equal(event.functions[0].guest_count, 0);
  assert.equal(event.functions[0].event_date, null);
  assert.equal(event.follow_ups.length, 2);
  assert(event.follow_ups.every((f) => f.recipient_contact_id === event.contacts[0].id));
  assert.equal(event.follow_ups[0].assignee_staff_id, other);
  assert.equal(event.follow_ups[1].assignee_staff_id, owner);
  assert.equal(new Date(event.follow_ups[0].due_at).toISOString(), "2026-12-18T18:35:00.000Z");
  console.log("Manual intake replay, shared recipient, independent assignments and IST reload passed");
  return id;
}
