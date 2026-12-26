import { saveQuote } from "../src/utils/lib/crm/quotes.server";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { FixtureSession } from "./crm-integration";
import { getEventWithHistory as getEvent } from "./crm-record";
import { createEvent } from "./crm-legacy-fixture";
import { editNotes } from "../src/utils/lib/crm/events.server";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { changeOpenStage } from "../src/utils/lib/crm/openStage.server";
import { changeAppointment } from "../src/utils/lib/crm/appointments.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { listSearchContacts } from "../src/utils/lib/crm/searchContacts";
import { searchEvents } from "../src/utils/lib/crm/eventSearch";
import { filterEvents, noFilters } from "../src/utils/lib/crm/eventFilters";

import { markEventLost } from "../src/utils/lib/crm/outcomes.server";

export async function testReopen(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
) {
  assert(a.staff && b.staff);
  const owner = a.staff.id;
  const rep = b.staff.id;
  for (const quoted of [true, false]) {
    const { event_id } = await createEvent(a.token, { ...input, request_id: randomUUID() });
    const read = async () => {
      const event = await getEvent(b.client, event_id);
      assert(event);
      return event;
    };
    const matches = async (query: string, staff: string, stage?: "lost" | "quote_sent" | "new_inquiry") => {
      const rows = await listTimeline(b.client, rep);
      const contacts = await listSearchContacts(b.client, rep);
      return filterEvents(searchEvents(rows, contacts, query).events, {
        ...noFilters,
        staff: [staff],
        stage: stage ? [stage] : [],
      }).matches.filter((e) => e.id === event_id);
    };
    await changeAppointment(a.token, {
      operation: "schedule",
      event_id,
      request_id: randomUUID(),
      scheduled_at: "2099-03-01T15:00+05:30",
    });
    let quote_id: string | null = null;
    if (quoted) {
      const quote = {
        eventId: event_id,
        revision: (await read()).revision,
        request_id: randomUUID(),
        title: "Wedding",
        amount_paise: 32500000,
        notes: null,
        previous_version_id: null,
      };
      const { versionId, revision } = await saveQuote(a.token, quote);
      const preview = { mode: "preview", eventId: event_id, revision, versionId };
      const offer = await recordSentQuote(a.token, preview);
      assert(offer.kind === "preview");
      const saved = await recordSentQuote(a.token, {
        ...preview,
        mode: "confirm",
        request_id: randomUUID(),
        fingerprint: offer.fingerprint,
      });
      assert(saved.kind === "saved");
      quote_id = saved.id;
      await saveQuote(a.token, {
        ...quote,
        revision: (await read()).revision,
        request_id: randomUUID(),
        amount_paise: 123400,
        previous_version_id: versionId,
      });
    }
    const close = async (declined: boolean) =>
      markEventLost(a.token, {
        event_id,
        request_id: randomUUID(),
        revision: (await read()).revision,
        quote_id,
        decision: declined ? "declined" : "no_response",
        reason: declined ? "Price too high" : null,
        note: "Private loss note",
      });
    // Put the first reopening at revision 9 and the second loss at 10.
    // A textual sort would now select an obsolete decision.
    for (let revision = (await read()).revision; revision < 7; revision++) {
      await editNotes(a.token, event_id, revision, "Planning note " + revision);
    }
    const loss = await close(true);
    const closed = await read();
    assert.equal(closed.stage, "lost");
    assert.equal(closed.loss?.id, loss.id);
    assert.equal(closed.loss?.owner_staff_id, owner);
    assert.equal(closed.loss?.amount_paise, quoted ? 32500000 : null);
    assert.equal(closed.loss?.reason, "Price too high");
    assert(closed.follow_ups.length && closed.follow_ups.every((f) => f.closed_by_event && f.completed_at));
    assert.equal((await matches("Demo Bride", owner, "lost")).length, 1);
    assert.equal((await matches("Demo Bride", owner)).length, 0);
    assert.equal((await matches("9876543210", owner, "lost")).length, 1);
    assert.equal((await matches("9876543210", rep, "lost")).length, 0);
    const appointments = async () =>
      (await db.query("select * from crm_visit_appointments where event_id=$1", [event_id])).rows;
    const retired = await appointments();
    assert.equal(retired[0].closed_by_event, true);
    const stage = quoted ? "quote_sent" : "new_inquiry";
    const command = { event_id, stage, revision: closed.revision, request_id: randomUUID() };
    await assert.rejects(changeOpenStage(outsider.token, command), { code: "42501" });
    await assert.rejects(changeOpenStage(a.token, { ...command, revision: 1 }), { code: "CR003" });
    const saved = await changeOpenStage(b.token, command);
    const active = await read();
    assert.equal(active.stage, stage);
    assert.equal(active.owner_staff_id, owner);
    assert.equal(active.sentPrice?.id ?? null, quote_id);
    assert.deepEqual(active.follow_ups, closed.follow_ups);
    assert.deepEqual(await appointments(), retired);
    assert.equal((await matches("Demo Bride", owner, stage)).length, 1);
    assert.equal((await matches("Demo Bride", owner, "lost")).length, 0);
    await assert.rejects(changeOpenStage(b.token, {
      ...command, stage: quoted ? "new_inquiry" : "quote_sent",
    }), { code: "CR002" });
    const again = await close(false);
    const latest = await read();
    assert.equal(latest.loss?.id, again.id);
    assert.equal(latest.loss?.kind, "no_response");
    assert.deepEqual(await changeOpenStage(b.token, command), { ...saved, replayed: true });
    assert.deepEqual(await read(), latest);
    const next = { ...command, revision: latest.revision, request_id: randomUUID() };
    const race = await Promise.allSettled([a, b].map(({ token }) => changeOpenStage(token, next)));
    assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(race.find((r) => r.status === "rejected")?.reason.code, "CR003");
    const final = await read();
    assert.equal(final.stage, stage);
    assert.equal(final.history.filter((e) => e.kind === "inquiry_reopened").length, 2);
    assert.deepEqual(final.follow_ups, closed.follow_ups);
  }
  console.log("Reopening preserved decisions and retired work across repeated losses, retries and races");
}
