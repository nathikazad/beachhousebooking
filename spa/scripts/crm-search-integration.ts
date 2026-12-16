import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent } from "../src/utils/lib/crm/events.server";
import { getEvent } from "../src/utils/lib/crm/reads";
import { listSearchContacts } from "../src/utils/lib/crm/searchContacts";
import { searchEvents } from "../src/utils/lib/crm/eventSearch";

export async function checkEventSearch(
  token: string,
  ownerId: string,
  reader: SupabaseClient,
  staffId: string,
  outsider: SupabaseClient,
  anonymous: SupabaseClient,
) {
  const save = (contacts: CreateEvent["contacts"], name: string, event_date: string) =>
    createEvent(token, {
      request_id: randomUUID(),
      owner_staff_id: ownerId,
      channel: "call",
      received_on: "2026-12-17",
      contacts,
      functions: [{ name, event_date }],
      follow_ups: [
        {
          assignee_staff_id: ownerId,
          recipient_key: "a",
          action: "call",
          due_at: "2026-12-18T12:00:00+05:30",
        },
      ],
    });

  const first = await save(
    [
      { key: "a", is_primary: true, full_name: "Example Asha", phone: "9123456780" },
      { key: "b", is_primary: false, full_name: "Example Navya", phone: "+91 91234 56780" },
    ],
    "Engagement",
    "2027-01-12",
  );
  const engagement = await getEvent(reader, first.event_id);
  assert(engagement);
  const [asha, navya] = engagement.contacts;
  assert.notEqual(asha.person_id, navya.person_id);
  const second = await save(
    [{ key: "a", is_primary: true, existing_person_id: navya.person_id }],
    "Wedding",
    "2027-03-10",
  );
  const wedding = await getEvent(reader, second.event_id);
  assert(wedding);
  const events = [engagement, wedding];
  const links = await listSearchContacts(reader, staffId);
  for (const query of ["nAvY", "+91 (91234) 56780", "9123456780", "456-780"]) {
    const { events: found, matchedNames } = searchEvents(events, links, query);
    assert.deepEqual(
      found.map((event) => event.id),
      [first.event_id, second.event_id],
    );
    assert.deepEqual(matchedNames.get(first.event_id), ["Example Navya"]);
    assert.deepEqual(
      found.map((event) => event.functions[0].name),
      ["Engagement", "Wedding"],
    );
  }
  assert.deepEqual(searchEvents(events, links, "Asha").events, [engagement]);
  assert.deepEqual(searchEvents(events, links, "No such person").events, []);
  // Prove the underlying policies independently of the final membership check.
  for (const table of ["crm_event_contacts", "crm_people"]) {
    const denied = await outsider.from(table).select("id").limit(1);
    assert.equal(denied.error, null);
    assert.deepEqual(denied.data, []);
    const guest = await anonymous.from(table).select("id").limit(1);
    assert.equal(guest.error?.code, "42501");
  }
  await assert.rejects(listSearchContacts(outsider, staffId), { code: "42501" });
  await assert.rejects(listSearchContacts(anonymous, staffId), { code: "42501" });
  console.log("Event search across shared phones, linked people, inquiries and access boundaries passed");
}
