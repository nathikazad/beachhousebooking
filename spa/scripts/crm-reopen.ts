import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { FixtureSession } from "./crm-integration";
import { getEventWithHistory as getEvent } from "./crm-record";
import {
  createEvent,
  asStaff,
  editPricing,
  editNotes,
} from "../src/utils/lib/crm/events.server";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";
import { recordSentQuote } from "../src/utils/lib/crm/quoteSent.server";
import { reopenInquiry } from "../src/utils/lib/crm/reopen.server";
import { changeAppointment } from "../src/utils/lib/crm/appointments.server";
import { readAppointments } from "../src/utils/lib/crm/appointments";
import { listReminders } from "../src/utils/lib/crm/today";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { listSearchContacts } from "../src/utils/lib/crm/searchContacts";
import { searchEvents } from "../src/utils/lib/crm/eventSearch";
import { filterEvents } from "../src/utils/lib/crm/eventFilters";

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
  const create = async (estimate_paise: number) =>
    (
      await createEvent(a.token, {
        ...input,
        request_id: randomUUID(),
        estimate_paise,
      })
    ).event_id;
  const other = await getEvent(a.client, await create(0));
  assert(other);
  for (const quoted of [true, false]) {
    const event_id = await create(quoted ? 32500000 : 0);
    const read = async () => {
      const event = await getEvent(b.client, event_id);
      assert(event);
      return event;
    };
    const matches = async (
      query: string,
      staff: string,
      stage: "lost" | "quote_sent" | "new_inquiry",
    ) => {
      const rows = await listTimeline(b.client, rep);
      const contacts = await listSearchContacts(b.client, rep);
      return filterEvents(searchEvents(rows, contacts, query).events, {
        staff: [staff],
        stage: [stage],
        visit: [],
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
      const preview = {
        mode: "preview",
        eventId: event_id,
        revision: (await read()).revision,
      };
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
      await editPricing(a.token, {
        eventId: event_id,
        revision: (await read()).revision,
        estimate_paise: 123400,
        budget_paise: null,
        next_promise: null,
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
    assert(
      closed.follow_ups.length &&
        closed.follow_ups.every((f) => f.closed_by_event && f.completed_at),
    );
    assert.equal((await matches("Demo Bride", owner, "lost")).length, 1);
    assert.equal((await matches("9876543210", owner, "lost")).length, 1);
    assert.equal((await matches("9876543210", rep, "lost")).length, 0);
    const appointments = async () =>
      (
        await db.query(
          "select * from crm_visit_appointments where event_id=$1",
          [event_id],
        )
      ).rows;
    const retired = await appointments();
    assert.equal(retired[0].closed_by_event, true);
    const item = {
      action: "call",
      recipient_contact_id: closed.contacts[1].id,
      assignee_staff_id: owner,
      due_at: "2027-01-01T00:05:00+05:30",
      note: "Confirm date",
    };
    const command = {
      event_id,
      loss_id: loss.id,
      revision: closed.revision,
      request_id: randomUUID(),
      owner_staff_id: rep,
      item,
    };
    const reopen = (patch: object = {}) =>
      reopenInquiry(b.token, { ...command, ...patch });
    await assert.rejects(reopenInquiry(outsider.token, command), {
      code: "42501",
    });
    await assert.rejects(reopen({ loss_id: randomUUID() }), { code: "CR003" });
    const {
      data: { user },
    } = await outsider.client.auth.getUser();
    assert(user);
    const [{ id: inactive }] = (
      await db.query(
        "insert into crm_staff(auth_user_id,display_name,active) values ($1,'Inactive rep',false) returning id",
        [user.id],
      )
    ).rows;
    try {
      await assert.rejects(reopen({ owner_staff_id: inactive }), {
        code: "CR004",
      });
      await assert.rejects(
        reopen({ item: { ...item, assignee_staff_id: inactive } }),
        { code: "CR004" },
      );
      await assert.rejects(reopenInquiry(outsider.token, command), {
        code: "42501",
      });
    } finally {
      await db.query("delete from crm_staff where id=$1", [inactive]);
    }
    await assert.rejects(
      reopen({ item: { ...item, assignee_staff_id: randomUUID() } }),
      { code: "CR004" },
    );
    await assert.rejects(
      reopen({ item: { ...item, recipient_contact_id: other.contacts[0].id } }),
      {
        code: "23503",
      },
    );
    await db.query(
      `alter table crm_event_history add constraint reject_test_reopen check (kind <> 'inquiry_reopened' or event_id <> '${event_id}'::uuid) not valid`,
    );
    try {
      await assert.rejects(reopen(), { code: "23514" });
    } finally {
      await db.query(
        "alter table crm_event_history drop constraint reject_test_reopen",
      );
    }
    assert.deepEqual(await read(), closed);
    const results = await Promise.all([
      reopen({
        event_id: event_id.toUpperCase(),
        loss_id: loss.id.toUpperCase(),
        owner_staff_id: rep.toUpperCase(),
        request_id: command.request_id.toUpperCase(),
        item: {
          ...item,
          recipient_contact_id: item.recipient_contact_id.toUpperCase(),
          assignee_staff_id: owner.toUpperCase(),
        },
      }),
      reopen(),
    ]);
    assert.equal(results[0].id, results[1].id);
    assert.notEqual(results[0].replayed, results[1].replayed);
    await assert.rejects(reopen({ item: { ...item, note: "Changed" } }), {
      code: "CR002",
    });
    const active = await read();
    const stage = quoted ? "quote_sent" : "new_inquiry";
    assert.equal(active.stage, stage);
    assert.equal(active.loss, undefined);
    assert.deepEqual(
      active.sentPrice,
      quoted ? { id: quote_id, amount_paise: 32500000, gst: null } : undefined,
    );
    assert.equal(active.owner_staff_id, rep);
    assert.equal(active.revision, closed.revision + 1);
    assert.deepEqual(active.history.slice(0, -1), closed.history);
    const entry = active.history.at(-1)!;
    assert.equal(entry.kind, "inquiry_reopened");
    assert.equal(entry.actor_staff_id, rep);
    const receipt = entry.details as {
      owner_staff_id: string;
      work: {
        assignee_staff_id: string;
        recipient_name: string;
        action: string;
        due_at: string;
      };
    };
    assert.equal(receipt.owner_staff_id, rep);
    assert.equal(receipt.work.assignee_staff_id, owner);
    assert.equal(
      receipt.work.recipient_name,
      closed.contacts[1].person.full_name,
    );
    assert.equal(receipt.work.action, item.action);
    assert.equal(Date.parse(receipt.work.due_at), Date.parse(item.due_at));
    await assert.rejects(
      db.query("update crm_event_history set details='{}' where id=$1", [
        entry.id,
      ]),
      { code: "23514" },
    );
    await assert.rejects(
      db.query("delete from crm_event_history where id=$1", [entry.id]),
      { code: "23514" },
    );
    await assert.rejects(
      db.query(
        `insert into crm_event_history(event_id,actor_staff_id,kind,details)
         select event_id,actor_staff_id,kind,details from crm_event_history where id=$1`,
        [entry.id],
      ),
      { code: "23505" },
    );
    assert.equal(active.estimate_paise, quoted ? 123400 : 0);
    assert.equal(
      (entry.details as { amount_paise: number | null }).amount_paise,
      quoted ? 32500000 : null,
    );
    assert.equal(
      (entry.details as { quote_id: string | null }).quote_id,
      quote_id,
    );
    assert(
      Date.parse(entry.occurred_at) >=
        Date.parse(closed.history.at(-1)!.occurred_at),
    );
    assert.equal((entry.details as { loss_id: string }).loss_id, loss.id);
    assert.deepEqual(
      active.follow_ups.filter((f) => f.closed_by_event),
      closed.follow_ups,
    );
    assert.deepEqual(await appointments(), retired);
    assert.deepEqual(await readAppointments(b.client, event_id), []);
    const work = active.follow_ups.filter((f) => !f.completed_at);
    assert.equal(work.length, 1);
    assert.equal(work[0].recipient_contact_id, item.recipient_contact_id);
    const today = await listReminders(a.client, owner, new Date(item.due_at));
    const otherToday = await listReminders(
      b.client,
      rep,
      new Date(item.due_at),
    );
    assert.equal(
      otherToday.some((w) => w.event_id === event_id),
      false,
    );
    assert.equal(
      today.find((w) => w.id === work[0].id)?.recipient.person.full_name,
      closed.contacts[1].person.full_name,
    );
    assert.deepEqual(
      today.filter((w) => w.event_id === event_id).map((w) => w.id),
      [work[0].id],
    );
    assert.equal((await matches("9876543210", rep, stage)).length, 1);
    assert.equal((await matches("Demo Bride", rep, "lost")).length, 0);

    // Even a successful replay of the first request must leave a later loss closed.
    const again = await close(false);
    const latest = await read();
    assert.equal(latest.revision, 10);
    assert.equal(latest.loss?.id, again.id);
    assert.equal(latest.loss?.kind, "no_response");
    assert.equal(latest.loss?.previous_stage, stage);
    assert.equal(
      (await matches("9876543210", rep, "lost"))[0]?.lossReason,
      "No response",
    );
    assert.equal((await reopen()).replayed, true);
    assert.deepEqual(await read(), latest);
    const next = {
      ...command,
      revision: latest.revision,
      request_id: randomUUID(),
    };
    await assert.rejects(reopenInquiry(a.token, next), { code: "CR003" });
    const race = await Promise.allSettled(
      [a, b].map(({ token }) =>
        reopenInquiry(token, { ...next, loss_id: again.id }),
      ),
    );
    assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(
      race.find((r) => r.status === "rejected")?.reason.code,
      "CR003",
    );
    const final = await read();
    assert.equal(final.stage, stage);
    assert.equal(
      final.history.filter((e) => e.kind === "inquiry_reopened").length,
      2,
    );
    assert.equal(final.follow_ups.filter((f) => !f.completed_at).length, 1);
  }
  // A raw stage change has no decision to restore. A conversion belongs to Booking.
  for (const stage of ["converted", "lost"]) {
    await asStaff(a.token, (tx) =>
      tx.query(
        "update crm_events set stage=$2,updated_by=crm_current_staff_id(),revision=revision+1 where id=$1",
        [other.id, stage],
      ),
    );
    const row = await getEvent(a.client, other.id);
    assert(row);
    await assert.rejects(
      reopenInquiry(a.token, {
        event_id: row.id,
        revision: row.revision,
        loss_id: randomUUID(),
        request_id: randomUUID(),
        owner_staff_id: owner,
        item: {
          recipient_contact_id: row.contacts[0].id,
          assignee_staff_id: owner,
          due_at: "2027-01-01T10:00+05:30",
          action: "call",
        },
      }),
      { code: "CR003" },
    );
    assert.deepEqual(await getEvent(a.client, other.id), row);
  }
  console.log(
    "Reopening preserved decisions and retired work across repeated losses, retries and races",
  );
}
