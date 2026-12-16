import { expect, it, vi, afterEach } from "vitest";
import { weddings } from "../../../../scripts/crm-chat-examples";
import { historyFor, localExamples, messageDay, messageTime, readConversation } from "./whatsapp";
import type { EventRecord } from "./reads";

const [[meera, rohan, nisha], [asha, leela, dev]] = weddings;

it("uses verified outbound across the full history, regardless of page, order or newer replies", () => {
  const messages = [...meera.conversation.messages].reverse();
  const result = readConversation({ coverage: "complete", messages });
  expect(result.status).toBe("Last contacted 15 Dec 2026 · 4:30 pm");
  expect(result.messages).toEqual(meera.conversation.messages);
  expect(readConversation(rohan.conversation).status).toContain("12 Dec 2026 · 4:21 pm");
  expect(readConversation(nisha.conversation).status).toBe("No WhatsApp messages");
  expect(readConversation({ coverage: "complete", messages: messages.slice(0, 2) }).status).toBe(
    "No verified outgoing messages",
  );
});

it("keeps incomplete, failed and hidden outbound distinct from an empty conversation", () => {
  expect(readConversation(asha.conversation)).toMatchObject({
    status: "Last contacted 14 Dec 2026 · 9:05 am",
    warning: "Partial history",
    multipleLines: true,
  });
  expect(readConversation(leela.conversation)).toMatchObject({
    status: "Last contacted 13 Dec 2026 · 12:15 pm",
    warning: "Sync failed · History as of 13 Dec 2026 · 7:00 pm",
  });
  const hidden = readConversation({ ...dev.conversation, messages: asha.conversation.messages });
  expect(hidden.status).toBeNull();
  expect(hidden.warning).toBe("Outgoing messages unavailable");
  expect(hidden.messages.map((m) => m.direction)).toEqual(["incoming"]);
  expect(readConversation({ coverage: "partial", messages: [] }).status).toBeNull();
});

it("groups on Indian midnight", () => {
  expect(messageDay("2026-12-15T18:29:59Z")).toBe("Tue, 15 Dec 2026");
  expect(messageDay("2026-12-15T18:30:00Z")).toBe("Wed, 16 Dec 2026");
  expect(messageTime("2026-12-15T18:30:00Z")).toBe("12:00 am");
});

it("binds only the original event, membership, person and unchanged identity", () => {
  const example = { ...asha, eventId: "e", contactId: "c", personId: "p" };
  const contact = {
    id: "c",
    person_id: "p",
    person: { full_name: asha.name, phone_e164: asha.phone },
  } as EventRecord["contacts"][number];
  const event = { id: "e", contacts: [contact] };
  expect(historyFor(event, [example]).get("c")?.messages).toEqual(asha.conversation.messages);
  for (const change of [
    { eventId: "x" },
    { contactId: "x" },
    { personId: "x" },
    { name: leela.name },
    { phone: dev.phone },
  ]) {
    expect(historyFor(event, [{ ...example, ...change }]).size).toBe(0);
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("never enables fixtures without both loopback endpoints and explicit runner data", () => {
  vi.stubGlobal("window", { location: { hostname: "127.0.0.1" } });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:1234");
  expect(localExamples()).toEqual([]);
  vi.stubEnv("NEXT_PUBLIC_CRM_CHAT_DEMO", JSON.stringify([meera]));
  expect(localExamples()).toEqual([meera]);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
  expect(localExamples()).toEqual([]);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:1234");
  window.location.hostname = "example.invalid";
  expect(localExamples()).toEqual([]);
});
