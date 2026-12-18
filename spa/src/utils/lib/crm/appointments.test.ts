import { expect, it, vi } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import handler from "../../../pages/api/crm/appointments";
import { parseAppointment } from "./appointments";
import { asStaff } from "./events.server";
import { CrmInputError } from "./contracts";

vi.mock("./events.server", async (original) => ({
  ...(await original<typeof import("./events.server")>()),
  asStaff: vi.fn(),
}));

const plan = {
  operation: "schedule",
  event_id: crypto.randomUUID(),
  request_id: crypto.randomUUID(),
  scheduled_at: "2027-01-01T00:05:00+05:30",
  note: "  ",
};
const selected = { appointment_id: crypto.randomUUID(), version: 1 };

it("keeps planned and actual instants distinct and normalizes notes", () => {
  expect(parseAppointment(plan)).toEqual({ ...plan, note: null });
  expect(parseAppointment({ ...plan, ...selected, operation: "edit", note: " New time " }).note).toBe(
    "New time",
  );
  const { scheduled_at, ...rest } = plan;
  const done = { ...rest, ...selected, operation: "complete", visited_at: scheduled_at };
  expect(parseAppointment(done)).toEqual({ ...done, note: null });
  expect(() => parseAppointment({ ...done, scheduled_at })).toThrow(CrmInputError);
});

it("deletes a selected plan without a time or note", () => {
  const { scheduled_at, note: _note, ...rest } = plan;
  const removal = { ...rest, ...selected, operation: "delete", note: null };
  expect(parseAppointment(removal)).toEqual(removal);
  for (const extra of [{ scheduled_at }, { visited_at: scheduled_at }, { note: "Gone" }, { note: "" }])
    expect(() => parseAppointment({ ...removal, ...extra })).toThrow(CrmInputError);
  for (const missing of ["appointment_id", "version"] as const) {
    const { [missing]: _, ...partial } = removal;
    expect(() => parseAppointment(partial)).toThrow(CrmInputError);
  }
});

it.each([
  { operation: "edit" },
  { operation: "complete", ...selected },
  { ...selected },
  { operation: "edit", ...selected, version: 0 },
  { operation: "edit", ...selected, version: "1" },
  { operation: "log" },
  { actor_staff_id: plan.event_id },
  { note: 1 },
  { note: "x".repeat(2001) },
  { note: "bad\u0000" },
  { completed_visit_id: plan.event_id },
  { scheduled_at: "2027-02-29T13:00Z" },
  { scheduled_at: "2027-01-01T24:00Z" },
  { scheduled_at: "2027-01-01T00:05" },
  { scheduled_at: null },
  { request_id: null },
])("rejects malformed or untrusted input %j", (extra) => {
  expect(() => parseAppointment({ ...plan, ...extra })).toThrow(CrmInputError);
});

async function call(method: string, authorization?: string, extra = {}) {
  const req = { method, headers: { authorization }, body: { ...plan, ...extra } };
  const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), end: vi.fn(), json: vi.fn() };
  await handler(req as NextApiRequest, res as unknown as NextApiResponse);
  expect(res.setHeader).toHaveBeenCalledWith("Cache-Control", "private, no-store");
  return res;
}
it("requires POST and staff verification and hides database details", async () => {
  expect((await call("GET")).status).toHaveBeenCalledWith(405);
  expect((await call("POST")).status).toHaveBeenCalledWith(401);
  expect((await call("POST", "Bearer fixture", { scheduled_by: plan.event_id })).status).toHaveBeenCalledWith(
    400,
  );
  expect(asStaff).not.toHaveBeenCalled();
  for (const [code, status, kind] of [
    ["42501", 403, "denied"],
    ["CR002", 409, "changed_retry"],
    ["CR003", 409, "stale"],
    ["22023", 400, "invalid"],
    ["40001", 503, "retry"],
  ]) {
    vi.mocked(asStaff).mockRejectedValueOnce({ code, detail: "private" });
    const res = await call("POST", "Bearer fixture");
    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.json).toHaveBeenCalledWith({ kind });
  }
});
