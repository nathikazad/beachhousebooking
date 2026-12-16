import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { createEvent } from "../src/utils/lib/crm/events.server";
import { functionChoices, type FunctionChoices } from "../src/utils/lib/crm/functionChoices";
import { getEvent } from "../src/utils/lib/crm/reads";

type Login = { client: SupabaseClient; token: string };

export async function testFunctionChoices(input: CreateEvent, writer: Login, reader: Login, outsider: Login) {
  const haldi: FunctionChoices = {
    ...functionChoices(),
    venues: ["Blue House", "Annex"],
    dj: "no",
    kitchen: "yes",
    valet: "unsure",
    service_notes: "Separate entrance",
  };
  const sangeet: FunctionChoices = {
    ...functionChoices(),
    venues: ["Meadow Lane"],
    dj: "yes",
    kitchen: "yes",
    stay_requested: "yes",
    service_notes: "Sound check",
  };
  const request: CreateEvent = {
    ...input,
    request_id: randomUUID(),
    contacts: [{ key: "a", full_name: "Choice fixture", phone: "9876543208", is_primary: true }],
    follow_ups: [input.follow_ups[0]],
    functions: [
      { name: "Haldi", notes: "Early arrival", choices: haldi },
      { name: "Sangeet", notes: "Evening", choices: sangeet },
      { name: "Wedding" },
    ],
  };
  const reversed = {
    ...request,
    functions: [
      { ...request.functions[0], choices: { ...haldi, venues: [...haldi.venues].reverse() } },
      ...request.functions.slice(1),
    ],
  };
  const attempts = await Promise.all([request, reversed].map((event) => createEvent(writer.token, event)));
  const saved = attempts.find((attempt) => !attempt.replayed);
  assert(saved);
  assert.deepEqual(attempts.find((attempt) => attempt.replayed), { ...saved, replayed: true });
  await assert.rejects(
    createEvent(writer.token, {
      ...request,
      functions: [{ ...request.functions[0], choices: { ...haldi, dj: "yes" } }, ...request.functions.slice(1)],
    }),
    { code: "CR002" },
  );
  const record = await getEvent(reader.client, saved.event_id);
  assert(record);
  const [first, second, third] = record.functions;
  assert.equal(first.notes, "Early arrival");
  assert.deepEqual(functionChoices(first.choices), haldi);
  assert.deepEqual(functionChoices(second.choices), sangeet);
  assert.equal(third.choices, null);
  assert.equal(record.history.length, 1);
  assert.deepEqual(
    (await outsider.client.from("crm_function_choices").select("*").eq("function_id", first.id)).data,
    [],
  );
  for (const { client } of [reader, outsider]) {
    const write = await client.from("crm_function_choices").update({ dj: "yes" }).eq("function_id", first.id);
    assert.equal(write.error?.code, "42501");
  }
  console.log("Function choices, independent notes, legacy rows, replay and staff access passed");
}
