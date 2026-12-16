import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { FixtureSession } from "./crm-integration";
import { getEventWithHistory as getEvent } from "./crm-record";
import { asStaff, createEvent } from "../src/utils/lib/crm/events.server";
import { bookingLinks } from "../src/utils/lib/crm/bookingLinks.server";
import { functionChoices } from "../src/utils/lib/crm/functionChoices";
import { changeFunction } from "../src/utils/lib/crm/functions.server";
import { listTimeline } from "../src/utils/lib/crm/timeline";
import { filterEvents } from "../src/utils/lib/crm/eventFilters";
import type { CreateEvent } from "../src/utils/lib/crm/contracts";

// Disposable stack only. Do not repurpose the four seed rows or their occupancy.
export async function verifyBookingLinks(
  db: Client,
  input: CreateEvent,
  a: FixtureSession,
  b: FixtureSession,
  outsider: FixtureSession,
) {
  assert(a.staff && b.staff);
  const fixtureIds: string[] = [];
  async function reservation(day: string, status: string, property: string) {
    const start = day + "T04:30:00Z",
      end = day + "T14:30:00Z";
    const entry = {
      bookingType: "Event",
      events: [{ eventName: "Celebration", startDateTime: start, endDateTime: end, properties: [property] }],
    };
    const {
      rows: [row],
    } = await db.query(
      `insert into public.bookings(client_name,client_phone_number,status,
        check_in,check_out,properties,json) values ('Demo Bride','9876543210',$1,$2,$3,array[$4::property],array[$5::jsonb]) returning id::text`,
      [status, start, end, property, entry],
    );
    fixtureIds.push(row.id);
    return row.id as string;
  }
  const state = async (id: string, status: string) =>
    db.query("update public.bookings set status=$2 where id=$1", [id, status]);
  const snapshot = async () =>
    (await db.query("select * from public.bookings where id=any($1) order by id", [fixtureIds])).rows;
  const functions = [
    {
      name: "Reception",
      event_date: "2027-02-12",
      choices: { ...functionChoices(), venues: ["Blue House" as const], stay_requested: "yes" as const },
      stays: [{ property: "Glass House", guest_count: 14, notes: "Private family arrangement" }],
    },
    { name: "Wedding", event_date: "2027-02-14" },
  ];
  const make = async () =>
    (await createEvent(a.token, { ...input, functions, request_id: randomUUID() })).event_id;
  try {
    const reception = await reservation("2027-02-12", "preconfirmed", "bluehouse");
    const wedding = await reservation("2027-02-14", "confirmed", "glasshouse");
    const other = await reservation("2027-02-12", "quotation", "bluehouse");
    const id = await make();
    const read = async () => {
      const record = await getEvent(a.client, id);
      assert(record);
      return record;
    };
    const first = await read();
    const [r, w] = first.functions.map((f) => f.id);
    const preview = (booking_id: string, fn: string, revision = 1) => ({
      event_id: id,
      revision,
      action: "preview",
      booking_id,
      functions: [fn],
    });
    const list = async (revision: number) => {
      const data = await bookingLinks(a.token, { action: "list", event_id: id, revision });
      assert("links" in data);
      return data;
    };
    const prepare = async (booking: string, fn: string, revision: number, token = a.token) => {
      const command = preview(booking, fn, revision);
      const result = await bookingLinks(token, command);
      assert("proof" in result && !("paid" in result.booking));
      return { ...command, action: "link", proof: result.proof, request_id: randomUUID() };
    };
    await assert.rejects(bookingLinks(outsider.token, preview(reception, r)), { code: "42501" });
    await assert.rejects(bookingLinks(a.token, preview(wedding, r)), { kind: "schedule" });
    await assert.rejects(bookingLinks(a.token, preview(other, r)), { kind: "ineligible" });
    await assert.rejects(bookingLinks(a.token, preview("9223372036854775807", r)), { kind: "missing" });
    const secondId = await make();
    const second = await getEvent(b.client, secondId);
    assert(second);
    await assert.rejects(bookingLinks(a.token, preview(reception, second.functions[0].id)), {
      kind: "invalid",
    });
    const stale = await prepare(reception, r, 1);
    await state(reception, "cancelled");
    await assert.rejects(bookingLinks(a.token, stale), { kind: "changed" });
    assert.equal((await read()).revision, 1);
    await state(reception, "preconfirmed");
    const before = await snapshot();
    const command = await prepare(reception, r, 1);
    const saved = await Promise.all([bookingLinks(a.token, command), bookingLinks(a.token, command)]);
    assert.equal(saved.filter((x) => "replayed" in x && x.replayed).length, 1);
    await assert.rejects(bookingLinks(a.token, { ...command, functions: [w] }), { kind: "stale" });
    await assert.rejects(
      bookingLinks(a.token, { ...preview(reception, second.functions[0].id), event_id: secondId }),
      { kind: "duplicate" },
    );
    const partial = await read();
    assert.equal(partial.stage, "new_inquiry");
    assert.deepEqual(partial.follow_ups, first.follow_ups);
    assert.deepEqual(partial.functions, first.functions);
    assert.equal(partial.functions[0].stays[0].notes, "Private family arrangement");
    assert(!JSON.stringify(await list(2)).includes("Private family arrangement"));
    for (const operation of ["change_function", "change_function_with_choices"]) {
      await assert.rejects(
        asStaff(a.token, (db) =>
          db.query("select crm_private." + operation + "($1,2,'delete',$2,null)", [id, r]),
        ),
        { code: "23514" },
      );
    }
    await assert.rejects(
      changeFunction(a.token, {
        eventId: id,
        revision: 2,
        action: "edit",
        functionId: r,
        value: {
          ...functions[0],
          start_time: null,
          end_time: null,
          guest_count: null,
          notes: null,
          choices: { ...functions[0].choices, venues: ["Glass House"] },
        },
      }),
      { code: "23514" },
    );
    assert.deepEqual((await list(2)).covered, [r]);
    await assert.rejects(
      changeFunction(a.token, { eventId: id, revision: 2, action: "delete", functionId: r }),
      { code: "23514" },
    );
    await assert.rejects(
      changeFunction(a.token, { eventId: id, revision: 2, action: "delete", functionId: w }),
      { code: "23514" },
    );
    await assert.rejects(
      changeFunction(a.token, {
        eventId: id,
        revision: 2,
        action: "edit",
        functionId: r,
        value: {
          ...functions[0],
          event_date: "2027-02-18",
          start_time: null,
          end_time: null,
          guest_count: null,
          notes: null,
        },
      }),
      { code: "23514" },
    );
    const finalCommand = await prepare(wedding, w, 2, b.token);
    const competing = await prepare(wedding, w, 2);
    const race = await Promise.allSettled([
      bookingLinks(b.token, finalCommand),
      bookingLinks(a.token, competing),
    ]);
    assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
    const converted = await read();
    assert.equal(converted.stage, "converted");
    assert.deepEqual(converted.functions, first.functions);
    assert(converted.follow_ups.every((f) => f.completed_at && f.closed_by_event));
    const decisions = converted.history.filter((h) => h.kind === "stage_changed");
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].actor_staff_id, converted.updated_by);
    assert(decisions[0].occurred_at);
    assert.deepEqual(
      (decisions[0].details as { bookings: { status: string }[] }).bookings.map((row) => row.status),
      ["preconfirmed", "confirmed"],
    );
    const visible = async (owner: string, stage: "converted" | "new_inquiry") =>
      filterEvents(await listTimeline(a.client, a.staff!.id), {
        staff: [owner],
        stage: [stage],
        visit: [],
      }).matches.some((e) => e.id === id);
    assert(await visible(a.staff.id, "converted"));
    assert.deepEqual(await snapshot(), before);
    await state(reception, "confirmed");
    assert.equal((await list(3)).links[0].booking?.status, "confirmed");
    assert.deepEqual((await read()).history, converted.history);
    const reopen = {
      action: "reopen",
      event_id: id,
      revision: 3,
      owner: b.staff.id,
      request_id: randomUUID(),
      item: {
        assignee_staff_id: a.staff.id,
        recipient_contact_id: first.contacts[1].id,
        action: "call",
        due_at: "2027-01-07T10:00:00+05:30",
      },
    };
    await assert.rejects(bookingLinks(a.token, reopen), { kind: "stale" });
    await state(reception, "cancelled");
    const review = await list(3);
    assert.deepEqual(review.covered, [w]);
    assert.deepEqual(
      review.links.map((l) => l.functions),
      [[r], [w]],
    );
    await assert.rejects(
      bookingLinks(a.token, {
        ...reopen,
        item: { ...reopen.item, recipient_contact_id: second.contacts[0].id },
      }),
    );
    assert.equal((await read()).stage, "converted");
    await bookingLinks(a.token, reopen);
    assert.deepEqual(await bookingLinks(a.token, reopen), { revision: 4, replayed: true });
    const reopened = await read();
    assert.equal(reopened.stage, "new_inquiry");
    assert.equal(reopened.owner_staff_id, b.staff.id);
    assert(await visible(b.staff.id, "new_inquiry"));
    assert.deepEqual(
      reopened.follow_ups
        .filter((f) => !f.completed_at)
        .map((f) => [f.recipient_contact_id, f.assignee_staff_id]),
      [[first.contacts[1].id, a.staff.id]],
    );
    await state(other, "confirmed");
    await bookingLinks(a.token, await prepare(other, r, 4));
    assert.equal((await read()).stage, "converted");
    assert.deepEqual((await list(5)).covered, [w, r]);
    await db.query("delete from public.bookings where id=$1", [other]);
    assert.deepEqual((await list(5)).covered, [w]);
    console.log(
      "Verified Booking holds, confirmation, conversion races, cancellation, reopen, replacement and deletion passed",
    );
  } finally {
    await db.query("delete from public.bookings where id=any($1)", [fixtureIds]);
  }
}
