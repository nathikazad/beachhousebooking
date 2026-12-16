import { afterEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getEvent, type EventRecord } from "../../../utils/lib/crm/reads";
import { saveSection } from "./save";

vi.mock("../../../utils/lib/crm/reads", () => ({ getEvent: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const client = {
  auth: { getSession: async () => ({ data: { session: { user: { id: "rep" } } } }) },
} as unknown as SupabaseClient;
const target = { eventId: "event", revision: 2 };
const fn = {
  ...target,
  section: "function",
  child_id: "f",
  name: "Wedding",
  start_time: "11:00",
  end_time: null,
  event_date: "2027-04-07",
  guest_count: 0,
  notes: null,
} as const;

it("recognizes committed retries and preserves a different draft on a real conflict", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 409 })),
  );
  const inquiry = {
    ...target,
    section: "inquiry",
    received_on: "2026-12-17",
    channel: "call",
    referral_source: "Rep",
    form_number: null,
    bride_name: null,
  } as const;
  const contact = {
    ...target,
    section: "contact",
    child_id: "c",
    full_name: "Reena",
    phone: "+919876543210",
    relationship: null,
    responsibilities: null,
  } as const;
  vi.mocked(getEvent).mockResolvedValue({
    ...inquiry,
    revision: 3,
    contacts: [{ ...contact, id: "c", person: { full_name: contact.full_name, phone_e164: contact.phone } }],
    functions: [{ ...fn, id: "f", start_time: "11:00:00" }],
  } as unknown as EventRecord);
  for (const edit of [fn, inquiry, contact]) expect(await saveSection(client, "rep", edit)).toBe("saved");
  expect(await saveSection(client, "rep", { ...fn, guest_count: null })).toBe("stale");
  expect(await saveSection(client, "rep", { ...fn, child_id: "other" })).toBe("stale");
  expect(await saveSection(client, "rep", { ...contact, phone: "+919876543211" })).toBe("stale");
  expect(await saveSection(client, "rep", { ...inquiry, referral_source: null })).toBe("stale");
});

it("releases an unresponsive section save so the rep can retry", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    (_: string, { signal }: RequestInit) =>
      new Promise((_, reject) => {
        signal!.addEventListener("abort", () => reject(new Error("timeout")));
      }),
  );
  const assertion = expect(saveSection(client, "rep", fn)).rejects.toThrow("timeout");
  await vi.advanceTimersByTimeAsync(30000);
  await assertion;
});
