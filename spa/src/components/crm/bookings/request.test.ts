// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import type { Session } from "../follow-ups/model";
import { request } from "./request";
import { useBookingLinks } from "./useBookingLinks";

const auth = { data: { session: { user: { id: "rep" }, access_token: "fixture" } } };
const getSession = vi.fn(async () => auth);
const session = {
  staff: { id: "rep", auth_user_id: "rep" },
  client: { auth: { getSession } },
  recheck: vi.fn(),
} as unknown as Session;
vi.mock("../session", () => ({ useCrmSession: () => session }));
const event = { id: "event", revision: 4 } as EventRecord;
const list = { review: "a".repeat(64), covered: [], links: [], actions: {}, availability: {} };
const command = {
  action: "release_hold",
  event_id: event.id,
  revision: 4,
  request_id: "request",
  function_id: "function",
  proof: "a".repeat(64),
} as const;
const fetcher = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fetcher.mockReset();
});

it("rechecks denied access once and reads anew only on a new read version", async () => {
  fetcher
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json(list));
  const { result, rerender } = renderHook(
    ({ version, listVersion }) =>
      useBookingLinks({ ...session, staff: { ...session.staff }, listVersion }, { ...event }, version),
    { initialProps: { version: 1, listVersion: 1 } },
  );
  await waitFor(() => expect(result.current).toBeNull());
  rerender({ version: 1, listVersion: 2 });
  expect(result.current).toBeNull();
  expect(getSession).toHaveBeenCalledOnce();
  expect(session.recheck).toHaveBeenCalledOnce();
  rerender({ version: 2, listVersion: 2 });
  expect(result.current).toBeUndefined();
  await waitFor(() => expect(result.current).toEqual(list));
});

it("bounds authentication and never sends a late reservation request after timing out", async () => {
  vi.useFakeTimers();
  const slow = Promise.withResolvers<typeof auth>();
  getSession.mockReturnValueOnce(slow.promise);
  const timedOut = expect(request(session, command)).rejects.toMatchObject({ kind: "session" });
  await vi.advanceTimersByTimeAsync(15001);
  await timedOut;
  slow.resolve(auth);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(Response.json({ revision: 5, replayed: false }));
  await expect(request(session, command)).resolves.toMatchObject({ revision: 5 });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledWith(
    "/api/crm/booking-links",
    expect.objectContaining({
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Authorization: "Bearer fixture" },
      body: JSON.stringify(command),
    }),
  );
});

it("treats a late response after dispatch as unknown, never as an unsent request", async () => {
  vi.useFakeTimers();
  const slow = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(slow.promise);
  const timeout = expect(request(session, command)).rejects.toMatchObject({ kind: "retry" });
  await vi.advanceTimersByTimeAsync(15001);
  await timeout;
  slow.resolve(Response.json({ revision: 5, replayed: false }));
  await vi.advanceTimersByTimeAsync(1);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
});

it.each([
  { revision: 4, replayed: true },
  { revision: 5 },
  { revision: 6, replayed: false },
  { committed: false, revision: 5 },
])("rejects a malformed or mismatched write receipt %j", async (body) => {
  fetcher.mockResolvedValueOnce(Response.json(body));
  await expect(request(session, command)).rejects.toMatchObject({ kind: "retry" });
});

it.each([
  { revision: 5, replayed: false },
  { revision: 4, replayed: true },
  { committed: true },
  { committed: false, revision: 5 },
])("only accepts a proven replay or an explicit negative receipt when checking %j", async (body) => {
  fetcher.mockResolvedValueOnce(Response.json(body));
  await expect(request(session, { action: "reconcile", decision: command })).rejects.toMatchObject({
    kind: "retry",
  });
});

const slot = {
  start: "2027-02-12T04:30:00Z",
  end: "2027-02-12T10:30:00Z",
  venues: ["Blue House"],
  functions: [{ id: command.function_id, name: "Wedding", guests: 150 }],
};
const review = {
  action: "hold",
  proof: command.proof,
  customer: "Demo",
  periods: [slot],
  reopens: false,
  converts: false,
};

it.each([
  { reopens: true },
  { periods: [{ ...slot, functions: [...slot.functions, { name: "Other", id: "other", guests: 40 }] }] },
  { periods: [slot, slot] },
  { periods: [] },
  { periods: [{ ...slot, functions: [{ name: "Other", id: "other", guests: 40 }] }] },
])("rejects a review that does not represent only the requested hold %j", async (change) => {
  fetcher.mockResolvedValueOnce(Response.json({ ...review, ...change }));
  const { event_id, revision, function_id } = command;
  await expect(
    request(session, { event_id, revision, function_id, action: "review_hold", fill: {} }),
  ).rejects.toMatchObject({ kind: "retry" });
});
