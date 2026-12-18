import type { NextApiRequest, NextApiResponse } from "next";
import { expect, it, vi } from "vitest";
import reconcile from "../../../pages/api/crm/reconcile";
import { reconcileBookings } from "./reservationReconcile.server";
vi.mock("./reservationReconcile.server", () => ({ reconcileBookings: vi.fn() }));

async function call(body: unknown, authorization = "Bearer fixture") {
  const req = { method: "POST", headers: { authorization }, body };
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  await reconcile(req as NextApiRequest, res as unknown as NextApiResponse);
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}

it("only accepts an optional event ID, with authenticated authority", async () => {
  expect((await call({}, "")).status).toHaveBeenCalledWith(401);
  expect((await call({ stage: "confirmed" })).status).toHaveBeenCalledWith(400);
  expect(reconcileBookings).not.toHaveBeenCalled();
  const eventId = crypto.randomUUID();
  expect((await call({ eventId })).status).toHaveBeenCalledWith(204);
  expect(reconcileBookings).toHaveBeenCalledWith("fixture", eventId);
});

it.each([["42501", 403, "denied"], ["55P03", 503, "retry"]] as const)(
  "classifies %s without exposing Booking data", async (code, status, kind) => {
    vi.mocked(reconcileBookings).mockRejectedValueOnce({ code, detail: "sensitive" });
    const response = await call({});
    expect(response.status).toHaveBeenCalledWith(status);
    expect(response.json).toHaveBeenCalledWith({ kind });
  },
);
