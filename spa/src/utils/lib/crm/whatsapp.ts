import moment from "moment-timezone";
import type { EventRecord } from "./reads";

type Message = {
  id: string;
  at: string;
  body: string;
  line: string;
} & ({ direction: "incoming" } | { direction: "outgoing"; staff: string; verified: boolean });

export type Conversation = {
  messages: readonly Message[];
} & (
  | { coverage: "complete" | "partial" }
  | { coverage: "failed"; syncedAt: string }
  | { coverage: "incoming-only" }
);

// Each transcript is scoped to one saved membership. A verified outgoing
// message means its recipient was confirmed for this specific membership.
export type Example = {
  eventId: string;
  contactId: string;
  personId: string;
  name: string;
  phone: string;
  conversation: Conversation;
};

export function historyFor(event: Pick<EventRecord, "id" | "contacts">, examples: readonly Example[]) {
  const result = new Map<string, HistorySummary>();
  for (const example of examples) {
    if (example.eventId !== event.id) continue;
    const contact = event.contacts.find((row) => row.id === example.contactId);
    // Editing a person can preserve the membership or even the person ID.
    if (
      contact?.person_id === example.personId &&
      contact.person.full_name === example.name &&
      contact.person.phone_e164 === example.phone
    ) {
      // Remember that the number was shared even if a relative is later unlinked.
      const shared =
        event.contacts.some(
          (other) => other.id !== contact.id && other.person.phone_e164 === example.phone,
        ) || examples.some((other) => other.personId !== example.personId && other.phone === example.phone);
      result.set(contact.id, { ...readConversation(example.conversation), shared });
    }
  }
  return result;
}

const india = (at: string) => moment.tz(at, "Asia/Kolkata");
export const messageTime = (at: string) => india(at).format("h:mm a");
export const messageDay = (at: string) => india(at).format("ddd, D MMM YYYY");
const stamp = (at: string) => india(at).format("D MMM YYYY · h:mm a");

export type HistorySummary = ReturnType<typeof readConversation> & { shared: boolean };

export function readConversation(thread: Conversation) {
  const messages = thread.messages
    .filter((m) => thread.coverage !== "incoming-only" || m.direction === "incoming")
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const last = messages.filter((m) => m.direction === "outgoing" && m.verified).pop();
  const warning =
    thread.coverage === "failed"
      ? "Sync failed · History as of " + stamp(thread.syncedAt)
      : thread.coverage === "partial"
        ? "Partial history"
        : thread.coverage === "incoming-only"
          ? "Outgoing messages unavailable"
          : null;
  const status = last
    ? "Last contacted " + stamp(last.at)
    : warning
      ? null
      : messages.length
        ? "No verified outgoing messages"
        : "No WhatsApp messages";
  return { messages, status, warning, multipleLines: new Set(messages.map((m) => m.line)).size > 1 };
}

// The runner supplies only synthetic examples, solely for an opted-in local
// session. Normal builds contain neither the seed nor any conversation text.
export function localExamples(): Example[] {
  const data = process.env.NEXT_PUBLIC_CRM_CHAT_DEMO;
  if (
    !data ||
    typeof window === "undefined" ||
    window.location.hostname !== "127.0.0.1" ||
    !process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1:")
  )
    return [];
  return JSON.parse(data);
}
