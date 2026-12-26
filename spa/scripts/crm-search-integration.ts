import { saveQuote } from "../src/utils/lib/crm/quotes.server";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent } from "./crm-legacy-fixture";
import { getEvent } from "../src/utils/lib/crm/reads";
import { listSearchContacts } from "../src/utils/lib/crm/searchContacts";
import { listTimeline, groupEvents } from "../src/utils/lib/crm/timeline";
import { searchEvents } from "../src/utils/lib/crm/eventSearch";

export async function checkEventSearch(
  token: string,
  ownerId: string,
  reader: SupabaseClient,
  staffId: string,
  outsider: SupabaseClient,
  anonymous: SupabaseClient,
) {
  const save = async (
    contacts: CreateEvent["contacts"],
    functions: CreateEvent["functions"],
    paise: number,
  ) => {
    const saved = await createEvent(token, {
      request_id: randomUUID(),
      owner_staff_id: ownerId,
      channel: "call",
      received_on: "2026-12-17",
      contacts,
      functions,
      budget_paise: 89765400,
      follow_ups: [
        {
          assignee_staff_id: ownerId,
          recipient_key: "a",
          action: "call",
          due_at: "2026-12-18T12:00:00+05:30",
        },
      ],
    });
    await saveQuote(token, {
      eventId: saved.event_id, revision: 1, request_id: randomUUID(), previous_version_id: null,
      title: functions[0].name, amount_paise: paise, notes: null,
    });
    return saved;
  };

  const first = await save(
    [
      { key: "a", is_primary: true, full_name: "Example Asha", phone: "9123456780" },
      { key: "b", is_primary: false, full_name: "Example Navya", phone: "+91 91234 56780" },
    ],
    [{ name: "Engagement", event_date: "2027-01-12" }],
    0,
  );
  const engagement = await getEvent(reader, first.event_id);
  assert(engagement);
  const [asha, navya] = engagement.contacts;
  assert.notEqual(asha.person_id, navya.person_id);
  const second = await save(
    [{ key: "a", is_primary: true, existing_person_id: navya.person_id }],
    [
      { name: "Wedding", event_date: "2027-03-10" },
      { name: "Haldi", event_date: "2027-03-08" },
    ],
    19500005,
  );
  const events = (await listTimeline(reader, staffId)).filter(
    (event) => event.id === first.event_id || event.id === second.event_id,
  );
  for (const event of events) {
    assert(!("budget_paise" in event || "notes" in event));
  }
  const links = await listSearchContacts(reader, staffId);
  for (const query of ["nAvY", "+91 (91234) 56780", "9123456780", "456-780"]) {
    const { events: found, matchedNames } = searchEvents(events, links, query);
    const groups = groupEvents(found, "2026-12-17");
    assert.deepEqual(
      groups.map((group) => group.month),
      ["2027-01", "2027-03"],
    );
    assert.deepEqual(matchedNames.get(first.event_id), ["Example Navya"]);
    assert.deepEqual(
      groups.flatMap((group) =>
        group.rows.map((row) => [row.id, row.name, row.first, row.last, row.count, row.quoteCount]),
      ),
      [
        [first.event_id, "Engagement", "2027-01-12", "2027-01-12", 1, 1],
        [second.event_id, "Wedding", "2027-03-08", "2027-03-10", 2, 1],
      ],
    );
  }
  assert.deepEqual(
    searchEvents(events, links, "Asha").events.map((event) => event.id),
    [first.event_id],
  );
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
