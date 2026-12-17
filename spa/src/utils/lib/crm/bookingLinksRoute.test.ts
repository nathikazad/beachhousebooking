import type { NextApiRequest, NextApiResponse } from "next";
import { afterEach, expect, it, vi } from "vitest";
import { waitUntil } from "@vercel/functions";
import handler from "../../../pages/api/crm/booking-links";
import {
  createPreconfirmedInTransaction,
  releasePreconfirmedInTransaction,
  InvalidBookingError,
  StaleBookingError,
  type CalendarSyncPlan,
} from "../booking";
import { synchronizeCalendarInBackground } from "../calendar/calendarBackgroundSync";
import { BookingError } from "./bookingLinks.server";
import { handleReservation } from "./holds.server";

vi.mock("../booking", () => ({
  createPreconfirmedInTransaction: vi.fn(),
  releasePreconfirmedInTransaction: vi.fn(),
  InvalidBookingError: class extends Error {},
  StaleBookingError: class extends Error {},
}));
vi.mock("./holds.server", () => ({ handleReservation: vi.fn() }));
vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));
vi.mock("../calendar/calendarBackgroundSync", () => ({ synchronizeCalendarInBackground: vi.fn() }));

const body = { event_id: crypto.randomUUID(), action: "release_hold" };
async function call(authorization = "Bearer fixture", method = "POST") {
  const req = { method, headers: { authorization }, body };
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  await handler(req as NextApiRequest, res as unknown as NextApiResponse);
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}
const save = vi.mocked(handleReservation);
const calendarSync = {
  bookingId: 55,
  previousBooking: { status: "Preconfirmed", note: "private" },
  desiredBooking: { status: "Inquiry", note: "private" },
} as unknown as CalendarSyncPlan;
const result = { revision: 8, replayed: false };
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("dispatches authenticated POST only through the two Booking operations", async () => {
  expect((await call("Bearer fixture", "GET")).status).toHaveBeenCalledWith(405);
  expect((await call("Basic fixture")).status).toHaveBeenCalledWith(401);
  expect(save).not.toHaveBeenCalled();
  save.mockResolvedValueOnce({ result, calendarSync });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  expect((await call()).json).toHaveBeenCalledWith(result);
  expect(save).toHaveBeenCalledWith("fixture", body, {
    createPreconfirmedInTransaction,
    releasePreconfirmedInTransaction,
  });
  expect(waitUntil).not.toHaveBeenCalled();
  expect(synchronizeCalendarInBackground).not.toHaveBeenCalled();
});

it("only schedules a configured calendar plan after the transaction and never returns it to staff", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
  const transaction = Promise.withResolvers<Awaited<ReturnType<typeof handleReservation>>>();
  save.mockReturnValueOnce(transaction.promise);
  const pending = call();
  expect(save).toHaveBeenCalledOnce();
  expect(waitUntil).not.toHaveBeenCalled();
  transaction.resolve({ result, calendarSync });
  const res = await pending;
  expect(res.json).toHaveBeenCalledWith(result);
  expect(waitUntil).toHaveBeenCalledOnce();
  expect(synchronizeCalendarInBackground).toHaveBeenCalledWith(
    55,
    calendarSync.previousBooking,
    calendarSync.desiredBooking,
  );
  save.mockResolvedValueOnce({ result: { ...result, replayed: true } });
  await call();
  expect(waitUntil).toHaveBeenCalledOnce();
});

it.each([
  [Object.create(StaleBookingError.prototype), 409, "changed"],
  [Object.create(InvalidBookingError.prototype), 400, "invalid"],
  [new BookingError("conflict"), 409, "conflict"],
  [new BookingError("denied"), 403, "denied"],
  [{ code: "42501" }, 403, "denied"],
  [{ code: "55P03" }, 503, "retry"],
  [{ code: "40P01" }, 503, "retry"],
  [{ code: "40001" }, 503, "retry"],
  [{ code: "CR002" }, 409, "changed_retry"],
  [{ code: "CR003" }, 409, "stale"],
  [{ code: "unknown" }, 500, "unexpected"],
] as const)("returns only the safe category for %j (%s %s)", async (error, status, kind) => {
  save.mockRejectedValueOnce(Object.assign(error, { detail: "private" }));
  const res = await call();
  expect(res.status).toHaveBeenCalledWith(status);
  expect(res.json).toHaveBeenCalledWith({ kind });
  expect(waitUntil).not.toHaveBeenCalled();
});
