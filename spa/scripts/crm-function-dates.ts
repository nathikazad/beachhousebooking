import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { filterEvents, noFilters } from "../src/utils/lib/crm/eventFilters";
import { searchEvents } from "../src/utils/lib/crm/eventSearch";
import { listTimeline, groupEvents } from "../src/utils/lib/crm/timeline";
import { listSearchContacts } from "../src/utils/lib/crm/searchContacts";
import { bookingLinks } from "../src/utils/lib/crm/bookingLinks.server";
import { functionChoices } from "../src/utils/lib/crm/functionChoices";
import { functionDraft, functionInput } from "../src/utils/lib/crm/functions";
import { changeFunction } from "../src/utils/lib/crm/functions.server";
import { checkInquiry, saveInquiry } from "../src/utils/lib/crm/matching.server";
import type { FixtureSession } from "./crm-integration";
import { assertBookingState, bookingStatus, list, prepare, read, refresh, release, target } from "./crm-reservation-fixtures";

export async function verifyFunctionDates(a: FixtureSession, b: FixtureSession) {
  assert(a.staff);
  const choices = functionChoices();
  choices.venues = ["Glass House"];
  const contacts = [{ key: "a", is_primary: true, full_name: "Meera Iyer", phone: "9850000138" }];
  const command = {
    request_id: randomUUID(),
    received_on: "2026-12-18",
    owner_staff_id: a.staff.id,
    channel: "call",
    contacts,
    functions: [
      { name: "Wedding", event_date: "2027-02-14", event_month: null, start_time: "16:00",
        end_time: "21:00", guest_count: 100, choices },
      { name: "Reception", event_date: null, event_month: "2027-02", choices },
      { name: "Haldi", event_date: null, event_month: null, choices },
    ],
  };
  const saved = await saveInquiry(a.token, command);
  assert.deepEqual(await saveInquiry(a.token, command), { ...saved, replayed: true });
  await assert.rejects(saveInquiry(a.token, {
    ...command, functions: command.functions.map((f, i) => i === 1 ? { ...f, event_month: "2027-03" } : f),
  }), { code: "CR002" });
  const event = await read(b, saved.event_id);
  assert.deepEqual(event.follow_ups, []);
  assert.deepEqual(event.functions.map((f) => [f.event_date, f.event_month]),
    [["2027-02-14", null], [null, "2027-02"], [null, null]]);
  const rows = await listTimeline(a.client, a.staff.id);
  const people = await listSearchContacts(a.client, a.staff.id);
  const hits = searchEvents(rows, people, "9850000138").events;
  for (const date of [["exact"], ["month"], ["undecided"], ["month", "undecided"]] as const) {
    const { matches: filtered }: { matches: typeof hits } = filterEvents(hits, {
      ...noFilters, date, stage: ["new_inquiry"], staff: [a.staff.id],
    });
    assert.deepEqual(filtered.map((row) => row.id), [event.id]);
    assert.equal(filtered[0].functions.length, 3);
    assert.equal(groupEvents(filtered, "2027-02-12")[0].rows[0].first, "2027-02-14");
  }
  const [wedding, reception, haldi] = event.functions;
  // Unlinked and otherwise editable. The old date cannot be removed while
  // keeping its times, even if a stale client sends that combination.
  await assert.rejects(changeFunction(b.token, {
    eventId: event.id, action: "edit", functionId: wedding.id, revision: event.revision,
    value: { ...functionInput(functionDraft(wedding)), event_date: null },
  }), { code: "23514", message: "Choose an exact day before entering a time" });
  assert.deepEqual(await read(b, event.id), event);
  const availability = await list(b, event);
  assert.deepEqual(Object.keys(availability.availability!), [wedding.id]);
  assert.deepEqual(availability.actions, { [wedding.id]: "hold" });
  const hold = await prepare(a, event, 0);
  const fill = { event_date: "2027-02-15", start_time: "15:00", end_time: "20:00", guest_count: 30 };
  for (const fn of [reception, haldi]) {
    const fields = { ...target(event), function_id: fn.id, fill };
    await assert.rejects(bookingLinks(a.token, { ...fields, action: "review_hold" }), { kind: "invalid" });
    await assert.rejects(bookingLinks(a.token, { ...hold.command, ...fields }), { kind: "invalid" });
  }
  assert.deepEqual(await read(a, event.id), event);
  await bookingLinks(a.token, hold.command);
  assert.deepEqual(await bookingLinks(a.token, hold.command), { revision: 2, replayed: true });
  const held = await read(b, event.id);
  assertBookingState(held, "pre_confirmed", { held: 1, confirmed: 0 });
  const refreshed = searchEvents(await listTimeline(a.client, a.staff.id), people, "9850000138").events;
  const filtered = filterEvents(refreshed, {
    ...noFilters, date: ["undecided"], stage: ["pre_confirmed"], staff: [a.staff.id],
  });
  assert.deepEqual(filtered.matches.map((row) => row.id), [held.id]);
  assert.deepEqual((await list(b, held)).actions, { [wedding.id]: "release_hold" });
  const downgrade = { ...functionDraft(wedding), event_date: "", start_time: "", end_time: "" };
  await assert.rejects(changeFunction(b.token, {
    eventId: event.id, action: "edit", functionId: wedding.id, revision: held.revision,
    value: { ...functionInput(downgrade), event_month: "2027-02" },
  }), { code: "23514" });
  assert.deepEqual(await read(a, event.id), held);

  const matches = await checkInquiry(b.token, contacts);
  assert.equal(matches.events[0].stage, "pre_confirmed");
  assert.deepEqual(matches.events[0].functions[1], {
    name: "Reception", date: null, month: "2027-02", venues: ["Glass House"],
  });
  const append = {
    ...command, request_id: randomUUID(), functions: [{ name: "Brunch", event_month: "2027-03" }],
    match: {
      snapshot: matches.snapshot, people: [{ key: "a", kind: "existing", personId: matches.people[0].id }],
      event: { kind: "update", eventId: event.id, revision: held.revision },
    },
  };
  const edit = {
    eventId: event.id, action: "edit", functionId: reception.id, revision: held.revision,
    value: { ...functionInput(functionDraft(reception)), event_date: "2027-02-15", event_month: null },
  };
  await changeFunction(a.token, edit);
  await assert.rejects(changeFunction(b.token, edit), { code: "CR003" });
  const edited = await read(b, event.id);
  assert.deepEqual(edited.functions, [wedding, { ...reception, event_date: "2027-02-15", event_month: null }, haldi]);
  assert.deepEqual((await list(a, edited)).actions, { [wedding.id]: "release_hold" });
  await assert.rejects(saveInquiry(b.token, append), { code: "CR003" });
  const fresh = await checkInquiry(b.token, contacts);
  assert.notEqual(fresh.snapshot, matches.snapshot);
  append.match.snapshot = fresh.snapshot;
  append.match.event.revision = edited.revision;
  await saveInquiry(b.token, append);
  assert.deepEqual(await saveInquiry(b.token, append), { ...saved, replayed: true });
  const added = await read(a, event.id);
  assertBookingState(added, "pre_confirmed", { held: 1, confirmed: 0 });
  assert.deepEqual(added.functions.slice(0, 3), edited.functions);
  assert.equal(added.functions[3].event_month, "2027-03");
  // An undecided date is still an open function when the exact date is confirmed.
  const booking = (await list(b, added)).links[0].id;
  await bookingStatus(b, booking, "Confirmed");
  const confirmed = await refresh(a, added.id);
  assertBookingState(confirmed, "confirmed", { held: 0, confirmed: 1 });
  assert.deepEqual(confirmed.functions, added.functions);
  const match = (await checkInquiry(b.token, contacts)).events[0];
  assert.equal(match.stage, "confirmed");
  assert.equal(match.fully_confirmed, false);
  await bookingStatus(b, booking, "Preconfirmed");
  const again = await refresh(a, added.id);
  assertBookingState(again, "pre_confirmed", { held: 1, confirmed: 0 });
  const giveBack = await release(a, again, 0);
  await bookingLinks(a.token, giveBack.command);
  const released = await read(b, event.id);
  assertBookingState(released, "new_inquiry", { held: 0, confirmed: 0 });
  assert.deepEqual(released.functions, added.functions);
  await changeFunction(a.token, {
    eventId: event.id, revision: released.revision, action: "add",
    value: { name: "Lunch", event_date: null, event_month: "2027-04" },
  });
  const manual = await read(b, event.id);
  assert.deepEqual(manual.functions.slice(0, 4), released.functions);
  const { name, event_date, event_month, start_time, end_time } = manual.functions[4];
  assert.deepEqual([name, event_date, event_month, start_time, end_time], ["Lunch", null, "2027-04", null, null]);
  console.log("Exact, month and undecided reload, manual Add, matched append, hold gates, release, stale edits and retries passed");
}
