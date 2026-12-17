import type { NextApiRequest, NextApiResponse } from "next";
import { afterEach, expect, it, vi } from "vitest";
import bookingApi from "../../pages/api/booking";

const db = vi.hoisted(() => vi.fn());
vi.mock("@/utils/lib/auth", () => ({ verifyAndGetPayload: () => ({ sub: "staff" }) }));
vi.mock("@/utils/lib/helper", () => ({ withDatabaseClient: db }));
vi.mock("@/utils/lib/db", () => ({}));
vi.mock("@/utils/lib/booking", () => import("./booking"));
vi.mock("@/utils/lib/occupancy", () => import("./occupancy"));
vi.mock("@/utils/lib/calendar/calendarBackgroundSync", () => ({}));
vi.mock("@/utils/lib/calendar/isolatedWorktree", () => import("./calendar/isolatedWorktree"));

afterEach(() => { vi.restoreAllMocks(); });

it.each([["POST", "save"], ["DELETE", "delete"]])(
  "reports unexpected %s failures without including private details", async (method, action) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.mockRejectedValueOnce(Object.assign(new Error("private booking data"), { code: "23505" }));
    const req = { method, body: { bookingId: 42, expectedRevision: 1 } };
    const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
    await bookingApi(req as NextApiRequest, res as unknown as NextApiResponse);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "BOOKING_WRITE_FAILED", message: expect.any(String) });
    expect(JSON.stringify(res.json.mock.calls)).not.toContain("private booking data");
    expect(log).toHaveBeenCalledExactlyOnceWith("Unexpected Booking write failure", {
      action, type: "Error", sqlState: "23505",
    });
  }
);
