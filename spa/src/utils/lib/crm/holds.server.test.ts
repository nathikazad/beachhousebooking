import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { request as sendReservation } from "../../../components/crm/bookings/request";
import { BookingConflictError } from "../occupancy";
import type { QueryExecutor } from "../helper";
import { hash, inventoryState } from "./bookingCoverage.server";
import { readAvailability } from "./availability.server";
import { periods } from "./reservationPeriods.server";
import { handleReservation } from "./holds.server";
import type { HoldReview } from "./holds";

vi.mock("../auth", () => ({
  fetchUser: async (id: string) => ({ id, displayName: "Demo Rep" }),
}));
vi.mock("./events.server", () => ({
  asStaff: async (_token: string, run: (db: QueryExecutor) => unknown) => run(db),
}));
vi.mock("./availability.server", async (original) => ({
  ...(await original<typeof import("./availability.server")>()),
  readAvailability: vi.fn(),
}));

const item = {
  id: crypto.randomUUID(),
  name: "Wedding",
  day: "2027-02-12",
  start: "10:00:00",
  end: "16:00:00",
  guests: 250,
  venues: ["Blue House"],
};
const event = { revision: 1, actor: crypto.randomUUID(), stage: "new_inquiry" };
const contact = {
  name: "Demo Customer",
  phone: "+12025550182",
  is_primary: true,
};
const target = {
  event_id: crypto.randomUUID(),
  revision: 1,
  function_id: item.id,
};
const start = "2027-02-12T04:30:00.000Z";
const end = "2027-02-12T10:30:00.000Z";
const row = {
  id: "53",
  revision: 1,
  consistent: true,
  status: "preconfirmed",
  name: contact.name,
  phone: contact.phone,
  periods: periods([
    {
      start,
      end,
      name: item.name,
      guests: item.guests,
      properties: ["Bluehouse"],
    },
  ]),
};
const occupancy = {
  id: row.id,
  property: "bluehouse",
  start: new Date(start),
  end: new Date(end),
  status: row.status,
};
const reference = {
  id: row.id,
  verified_status: "preconfirmed",
  previous_stage: "new_inquiry",
  functions: [item.id],
  current: [item.id],
  names: { [item.id]: item.name },
};
const available = {
  [item.id]: { "Blue House": { kind: "available" as const } },
};
const held = {
  [item.id]: {
    "Blue House": {
      kind: "held_here" as const,
      holder: "Demo Rep",
      start,
      end,
    },
  },
};
const read = vi.mocked(readAvailability);
const db: QueryExecutor = { query: vi.fn() };
const booking = {
  createPreconfirmedInTransaction: vi.fn(),
  releasePreconfirmedInTransaction: vi.fn(),
};
const run = (input: unknown) => handleReservation("session", input, booking);
const statements: string[] = [];

let items: (typeof item)[];
let linked: boolean;
let saved: typeof row;
const receipts = new Map<string, { fingerprint: string; revision: number }>();
let staff: typeof event;
let customer: typeof contact;
let inventory: (typeof occupancy)[];

beforeEach(() => {
  vi.stubEnv("JWT_SECRET", crypto.randomUUID());
  items = [item];
  linked = false;
  receipts.clear();
  saved = row;
  staff = event;
  customer = contact;
  inventory = [occupancy];
  statements.length = 0;
  read.mockResolvedValue(available);
  db.query = vi.fn(async (sql: string, args: unknown[] = []) => {
    statements.push(sql);
    if (sql.includes("current_setting('transaction_isolation')"))
      return { rows: [{ isolation: "read committed" }] };
    if (sql.includes("select stage,revision")) return { rows: [staff] };
    const key = String(args[2]);
    const receipt = receipts.get(key);
    if (sql.includes("select fingerprint")) return { rows: receipt ? [receipt] : [] };
    if (sql.includes("insert into crm_private.booking_receipts")) {
      if (!receipt)
        receipts.set(key, {
          fingerprint: String(args[3]),
          revision: Number(args[4]),
        });
      return { rows: [] };
    }
    if (sql.includes("from crm_private.booking_references"))
      return {
        rows: linked ? [{ ...reference, event_id: target.event_id }] : [],
      };
    if (sql.includes("from public.crm_functions f"))
      return {
        rows: items.map((item) => ({ ...item, event_id: target.event_id })),
      };
    if (sql.includes("select r.revision from crm_private.booking_receipts"))
      return { rows: receipt?.fingerprint.length === 64 ? [receipt] : [] };
    if (sql.includes("select crm_private.change_function_with_choices")) return { rows: [{ revision: 2 }] };
    if (sql.includes("from public.crm_event_contacts"))
      return { rows: [{ ...customer, event_id: target.event_id }] };
    if (sql.includes("from public.crm_staff")) return { rows: [{ auth_user_id: "auth-staff" }] };
    if (sql.includes("from public.bookings")) return { rows: [saved] };
    if (sql.includes("from public.booking_occupancies")) return { rows: inventory };
    if (sql.includes("returning function_id")) return { rows: [{ function_id: item.id }] };
    return { rows: [] };
  });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("round-trips hold and release reviews, acknowledgements and receipts through the browser contract", async () => {
  items = [item, last];
  const session = {
    staff: { auth_user_id: "verified" },
    client: {
      auth: {
        getSession: async () => ({
          data: {
            session: { user: { id: "verified" }, access_token: "fixture" },
          },
        }),
      },
    },
  } as unknown as Parameters<typeof sendReservation>[0];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("/api/crm/booking-links");
    const { result } = await run(JSON.parse(String(init.body)));
    return Response.json(result);
  });
  const list = await sendReservation(session, {
    action: "list",
    event_id: target.event_id,
    revision: 1,
  });
  expect(list).toMatchObject({ actions: { [item.id]: "hold" } });
  const preview = await sendReservation(session, {
    ...target,
    action: "review_hold",
    fill: {},
  });
  if (!("proof" in preview)) throw Error("Missing hold review");
  const create = {
    ...target,
    action: "hold" as const,
    fill: {},
    proof: preview.proof,
    request_id: crypto.randomUUID(),
  };
  booking.createPreconfirmedInTransaction.mockResolvedValueOnce({
    bookingId: 53,
  });
  expect(await sendReservation(session, create)).toEqual({
    revision: 2,
    replayed: false,
  });
  linked = true;
  staff = { ...event, revision: 2, stage: "new_inquiry" };
  read.mockResolvedValue(held);
  expect(await sendReservation(session, { action: "reconcile", decision: create })).toEqual({
    revision: 2,
    replayed: true,
  });
  const next = { ...target, revision: 2 };
  const release = await sendReservation(session, {
    ...next,
    action: "review_release",
  });
  if (!("proof" in release)) throw Error("Missing release review");
  const decision = {
    ...next,
    action: "release_hold" as const,
    proof: release.proof,
    request_id: crypto.randomUUID(),
  };
  booking.releasePreconfirmedInTransaction.mockImplementationOnce(async () => {
    saved = { ...row, revision: 2, status: "inquiry" };
    inventory = [];
    return { bookingId: 53 };
  });
  expect(await sendReservation(session, decision)).toEqual({
    revision: 3,
    replayed: false,
  });
  expect(await sendReservation(session, { action: "reconcile", decision })).toEqual({
    revision: 3,
    replayed: true,
  });
  expect(booking.createPreconfirmedInTransaction).toHaveBeenCalledOnce();
  expect(booking.releasePreconfirmedInTransaction).toHaveBeenCalledOnce();
});

async function reviewed(release = false) {
  const fields = release ? { ...target } : { ...target, fill: {} };
  const { result } = await run({
    ...fields,
    action: release ? "review_release" : "review_hold",
  });
  expect(result).toMatchObject({
    action: release ? "release_hold" : "hold",
    customer: contact.name,
  });
  return {
    ...fields,
    proof: (result as HoldReview).proof,
    action: release ? "release_hold" : "hold",
    request_id: crypto.randomUUID(),
  };
}

it("rejects incomplete backfill, shadow dates and status mismatches even outside the requested window", () => {
  expect(inventoryState(row, [occupancy])).toBe("verified");
  expect(inventoryState(row, [])).toBe("uncertain");
  expect(inventoryState(row, [{...occupancy, conflict: true}])).toBe("uncertain");
  expect(inventoryState(row, [occupancy, { ...occupancy, property: "castle" }])).toBe("uncertain");
  expect(inventoryState(row, [{ ...occupancy, status: "confirmed" }])).toBe("uncertain");
  expect(inventoryState({ ...row, status: "inquiry" }, [occupancy])).toBe("uncertain");
  expect(inventoryState({ ...row, status: "inquiry" }, [])).toBe("ended");
});

it("uses Booking's distinct properties and requires explicit unambiguous instants for coverage", () => {
  const [period] = row.periods;
  const legacy = periods([{ ...period, properties: ["Blue House", "Bluehouse"] }]);
  expect(inventoryState({ ...row, periods: legacy }, [occupancy])).toBe("verified");
  for (const value of [start.slice(0, -1), end, "2027-02-30T04:30:00Z", "2027-02-12T04:30:00+99:99"]) {
    const invalid = periods([{ ...period, start: value }]);
    expect(invalid).toEqual([]);
    expect(inventoryState({ ...row, periods: invalid }, [occupancy])).toBe("uncertain");
  }
});

it("binds exact customer, function, revision, actor and review to one consent", async () => {
  const cmd = await reviewed();
  await expect(run({ ...cmd, proof: "a".repeat(64) })).rejects.toMatchObject({
    kind: "changed",
  });
  staff = { ...event, actor: crypto.randomUUID() };
  await expect(run(cmd)).rejects.toMatchObject({ kind: "changed" });
  staff = event;
  customer = { ...contact, phone: "+12025550181" };
  await expect(run(cmd)).rejects.toMatchObject({ kind: "changed" });
  staff = { ...event, revision: 2 };
  await expect(run(cmd)).rejects.toMatchObject({ kind: "stale" });
  expect(booking.createPreconfirmedInTransaction).not.toHaveBeenCalled();
});

it("rechecks conflicting or unavailable inventory at write time before creating a reservation", async () => {
  const cmd = await reviewed();
  read.mockResolvedValueOnce(null);
  await expect(run(cmd)).rejects.toMatchObject({ kind: "uncertain" });
  read.mockResolvedValueOnce(held);
  await expect(run(cmd)).rejects.toMatchObject({ kind: "conflict" });
  booking.createPreconfirmedInTransaction.mockRejectedValueOnce(new BookingConflictError([]));
  await expect(run(cmd)).rejects.toMatchObject({ kind: "conflict" });
  expect(booking.createPreconfirmedInTransaction).toHaveBeenCalledTimes(1);
  expect(statements.some((sql) => sql.includes("insert into"))).toBe(false);
});

it.each([false, true])(
  "closes a missing receipt before a delayed original can reach Booking (release=%s)",
  async (release) => {
    if (release) {
      linked = true;
      read.mockResolvedValue(held);
    }
    const cmd = await reviewed(release);
    const check = { action: "reconcile", decision: cmd };
    expect((await run(check)).result).toEqual({ committed: false });
    expect((await run(check)).result).toEqual({ committed: false });
    await expect(run(cmd)).rejects.toMatchObject({ kind: "stale" });
    await expect(run({ ...check, decision: { ...cmd, proof: "c".repeat(64) } })).rejects.toMatchObject({
      kind: "stale",
    });
    expect(booking.createPreconfirmedInTransaction).not.toHaveBeenCalled();
    expect(booking.releasePreconfirmedInTransaction).not.toHaveBeenCalled();
    expect(statements.some((s) => s.includes("update public.crm_events"))).toBe(false);
  },
);

it("reads the exact receipt after a lost response and never calls Booking during reconciliation", async () => {
  const cmd = await reviewed();
  const check = { action: "reconcile", decision: cmd };
  expect(
    (
      await run({
        ...check,
        decision: { ...cmd, request_id: crypto.randomUUID() },
      })
    ).result,
  ).toEqual({
    committed: false,
  });
  expect(booking.createPreconfirmedInTransaction).not.toHaveBeenCalled();
  const calendarSync = { bookingId: 53 };
  booking.createPreconfirmedInTransaction.mockResolvedValueOnce({
    bookingId: 53,
    calendarSync,
  });
  expect(await run(cmd)).toEqual({
    result: { revision: 2, replayed: false },
    calendarSync,
  });
  expect(booking.createPreconfirmedInTransaction).toHaveBeenCalledWith(
    db,
    expect.objectContaining({ status: "Preconfirmed" }),
    { id: "auth-staff", displayName: "Demo Rep" },
  );
  expect(statements.some((sql) => sql.includes("insert into crm_private.booking_receipts"))).toBe(true);
  expect(receipts.get(cmd.request_id)).toEqual({
    fingerprint: hash(cmd),
    revision: 2,
  });
  staff = { ...event, revision: 3 };
  for (const payload of [check, cmd])
    expect(await run(payload)).toEqual({
      result: { revision: 2, replayed: true },
    });
  await expect(run({ ...cmd, function_id: crypto.randomUUID() })).rejects.toMatchObject({ kind: "stale" });
  expect(booking.createPreconfirmedInTransaction).toHaveBeenCalledTimes(1);
});

it("rolls back by throwing if Booking does not return an actual blocking reservation", async () => {
  const cmd = await reviewed();
  inventory = [];
  booking.createPreconfirmedInTransaction.mockResolvedValueOnce({
    bookingId: 53,
  });
  await expect(run(cmd)).rejects.toMatchObject({ kind: "changed" });
  expect(statements.some((sql) => sql.includes("insert into"))).toBe(false);
});

it("refuses a superset of the consented times even if it covers the function", async () => {
  const cmd = await reviewed();
  const early = "2027-02-12T03:30:00.000Z";
  saved = { ...row, periods: [{ ...row.periods[0], start: early }] };
  inventory = [{ ...occupancy, start: new Date(early) }];
  booking.createPreconfirmedInTransaction.mockResolvedValueOnce({
    bookingId: 53,
  });
  await expect(run(cmd)).rejects.toMatchObject({ kind: "changed" });
  expect(statements.some((sql) => sql.includes("insert into"))).toBe(false);
});

it("will not release another event, a changed reservation or a confirmed booking", async () => {
  read.mockResolvedValue(held);
  await expect(run({ action: "review_release", ...target })).rejects.toMatchObject({ kind: "changed" });
  linked = true;
  const cmd = await reviewed(true);
  saved = { ...row, revision: 2 };
  await expect(run(cmd)).rejects.toMatchObject({ kind: "changed" });
  saved = { ...row, status: "confirmed" };
  await expect(run(cmd)).rejects.toMatchObject({ kind: "changed" });
  expect(booking.releasePreconfirmedInTransaction).not.toHaveBeenCalled();
});

it("uses the ordered Booking locks and verifies Inquiry and freed inventory before retiring coverage", async () => {
  read.mockResolvedValue(held);
  linked = true;
  const cmd = await reviewed(true);
  booking.releasePreconfirmedInTransaction.mockResolvedValueOnce({
    bookingId: 53,
  });
  await expect(run(cmd)).rejects.toMatchObject({ kind: "changed" });
  expect(statements.some((sql) => sql.includes("set retired_at"))).toBe(false);
  booking.releasePreconfirmedInTransaction.mockImplementationOnce(async () => {
    saved = { ...row, status: "inquiry", revision: 2 };
    inventory = [];
    return { bookingId: 53 };
  });
  expect((await run(cmd)).result).toEqual({ revision: 2, replayed: false });
  expect(booking.releasePreconfirmedInTransaction).toHaveBeenCalledWith(db, 53, 1, {
    id: "auth-staff",
    displayName: "Demo Rep",
  });
  expect(statements.findIndex((sql) => sql.includes("for no key update"))).toBeLessThan(
    statements.findIndex((sql) => sql.includes("order by b.id for update")),
  );
  expect(statements.some((sql) => sql.includes("set retired_at"))).toBe(true);
});

it("refuses a stale transaction snapshot before calling Booking", async () => {
  const cmd = await reviewed();
  vi.mocked(db.query).mockResolvedValueOnce({
    rows: [{ isolation: "repeatable read" }],
  });
  await expect(run(cmd)).rejects.toMatchObject({ kind: "uncertain" });
  expect(booking.createPreconfirmedInTransaction).not.toHaveBeenCalled();
  expect(statements.some((sql) => sql.includes("set_config('lock_timeout','4s',true)"))).toBe(true);
});

const last = {
  ...item,
  id: crypto.randomUUID(),
  name: "Farewell",
  day: "2027-02-13",
};
it("stages the first hold without closing work regardless of sibling count", async () => {
  items = [item, last];
  const cmd = await reviewed();
  booking.createPreconfirmedInTransaction.mockResolvedValueOnce({
    bookingId: 53,
  });
  await run(cmd);
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("update public.crm_events"), [
    target.event_id,
    "pre_confirmed",
    1,
    0,
    false,
    2,
    event.actor,
  ]);
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("insert into public.crm_event_history"), [
    target.event_id,
    event.actor,
    "stage_changed",
    expect.objectContaining({
      previous_stage: "new_inquiry",
      stage: "pre_confirmed",
      source: "crm",
      bookings: [{ booking_id: row.id, status: row.status, function_ids: [item.id] }],
    }),
  ]);
});
it("rejects obsolete conversion and reopening actions", async () => {
  for (const action of ["remove_and_convert", "reopen", "removal_result"])
    await expect(run({ ...target, action })).rejects.toThrow("invalid_input");
});
