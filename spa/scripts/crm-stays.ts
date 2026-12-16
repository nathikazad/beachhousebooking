import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createEvent } from "../src/utils/lib/crm/events.server";
import { getEvent } from "../src/utils/lib/crm/reads";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";

export async function verifyStays(
  input: CreateEvent,
  token: string,
  reader: SupabaseClient,
  outsider: SupabaseClient,
) {
  const stays = [
    {
      property: "Glass House",
      guest_count: 15,
      notes: "Family",
      arrival_date: "2027-02-14",
      arrival_time: "23:30",
      departure_date: "2027-02-15",
      departure_time: "00:15",
    },
    { property: "Blue House", guest_count: 0 },
  ];
  const event = {
    ...input,
    request_id: randomUUID(),
    contacts: [{ key: "a", is_primary: true, full_name: "Stay fixture", phone: "9876500109" }],
    follow_ups: [input.follow_ups[0]],
    functions: [
      { name: "Wedding", event_date: "2027-02-15" },
      { name: "Wedding", event_date: "2027-02-14", stays },
      { name: "Wedding", stays: [{ property: "Blue House", guest_count: 8 }] },
    ],
  };
  const [one, two] = await Promise.all([createEvent(token, event), createEvent(token, event)]);
  assert.equal(one.event_id, two.event_id);
  assert.notEqual(one.replayed, two.replayed);
  const changed = event.functions.map((item, i) => (i === 1 ? { ...item, stays: [stays[0]] } : item));
  await assert.rejects(createEvent(token, { ...event, functions: changed }), { code: "CR002" });
  const saved = await getEvent(reader, one.event_id);
  assert(saved);
  assert.deepEqual(
    saved.functions.map((fn) => fn.stays.map((s) => [s.property, s.guest_count])),
    [
      [],
      [
        ["Glass House", 15],
        ["Blue House", 0],
      ],
      [["Blue House", 8]],
    ],
  );
  const fn = saved.functions[1];
  assert.deepEqual(fn.stays[0], {
    ...stays[0],
    function_id: fn.id,
    position: 1,
    arrival_time: "23:30:00",
    departure_time: "00:15:00",
  });
  const hidden = await outsider.from("crm_stays").select("*").eq("function_id", fn.id);
  assert.equal(hidden.error, null);
  assert.deepEqual(hidden.data, []);
  const write = await reader.from("crm_stays").delete().eq("function_id", fn.id);
  assert.equal(write.error?.code, "42501");
  console.log("Function stays, concurrent replay, changed retry, reload and RLS passed");
}
