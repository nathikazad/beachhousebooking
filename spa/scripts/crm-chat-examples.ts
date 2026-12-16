// Synthetic data for the opt-in loopback demo. The phone numbers are in
// the North American fictional 555-0100–0199 range. Never place a call.
import type { Conversation, Example } from "../src/utils/lib/crm/whatsapp";

const at = (time: string) => "2026-12-" + time + ":00+05:30";
let messageId = 0;
export const incoming = (time: string, body: string, line = "Events") =>
  ({ id: String(++messageId), direction: "incoming", at: at(time), body, line }) as const;
const sent = (time: string, body: string, staff = "Tejas", line = "Events", verified = true) =>
  ({ id: String(++messageId), direction: "outgoing", at: at(time), staff, body, line, verified }) as const;

type Participant = { key: string; name: string; role: string; phone: string; conversation: Conversation };

// Original worktrees stored these exact strings as keys. Never look up
// a saved identity by the current display name, role or phone number.
const originalKeys = new Map([
  ["Meera Iyer", "w1-p1"],
  ["Rohan Iyer", "w1-p2"],
  ["Nisha Shah", "w1-p3"],
  ["Asha Rao", "w2-p1"],
  ["Leela Rao", "w2-p2"],
  ["Dev Anand", "w2-p3"],
]);

export type SavedParticipant = Pick<Example, "eventId" | "contactId" | "personId"> & { fixture: string };

export function savedExamples(participants: Participant[], rows: SavedParticipant[]) {
  const saved = new Map(rows.map(({ fixture, ...ids }) => [originalKeys.get(fixture) ?? fixture, ids]));
  const examples: Example[] = [];
  for (const { key, name, phone, conversation } of participants) {
    const ids = saved.get(key);
    if (ids) examples.push({ ...ids, name, phone, conversation });
  }
  return examples;
}

export const weddings: Participant[][] = [
  [
    {
      key: "w1-p1",
      name: "Meera Iyer",
      role: "Bride",
      phone: "+12025550182",
      conversation: {
        coverage: "complete",
        messages: [
          incoming("09T10:15", "Are the dates available for our February wedding?"),
          sent("09T11:00", "Yes, we can show you the lawn this week."),
          incoming("10T09:30", "Can we come on Monday?"),
          sent("10T10:05", "Monday at noon works for us."),
          incoming("11T18:30", "Is there a covered area for the ceremony?"),
          sent("11T18:42", "Yes, we’ll show you both options."),
          incoming("14T11:32", "We’re on our way now."),
          sent("14T11:35", "Please come through the garden entrance."),
          incoming("14T13:15", "Thanks for showing us the lawn today. Can you include the kitchen?"),
          sent("14T14:16", "Yes, I’ve included the kitchen for all three functions."),
          incoming("15T16:18", "Could you send the revised estimate for all three functions?"),
          sent("15T16:30", "Of course, Meera. It’s ₹3,25,000 + GST for all three functions."),
          incoming("16T11:04", "We’re going through the quote now. Is valet parking included?"),
          incoming("16T11:06", "We’ll need it on both evenings."),
        ],
      },
    },
    {
      key: "w1-p2",
      name: "Rohan Iyer",
      role: "Brother",
      phone: "+12025550115",
      conversation: {
        coverage: "complete",
        messages: [
          incoming("12T15:48", "Hi, this is Meera’s brother Rohan. I’m helping with the wedding."),
          sent("12T16:15", "Hi Rohan, good to meet you at Blue House today.", "Yasmin"),
          incoming("12T16:18", "Please send me the revised quote when it’s ready."),
          sent("12T16:21", "Of course. I’ll share it here.", "Yasmin"),
        ],
      },
    },
    {
      key: "w1-p3",
      name: "Nisha Shah",
      role: "Planner",
      phone: "+12025550193",
      conversation: { coverage: "complete", messages: [] },
    },
  ],
  [
    {
      key: "w2-p1",
      name: "Asha Rao",
      role: "Bride",
      phone: "+12025550150",
      conversation: {
        coverage: "partial",
        messages: [
          sent("14T09:05", "The garden is available for your ceremony."),
          incoming("14T09:22", "Can we see it on Saturday?", "Visits"),
          sent("14T10:05", "Please confirm who will be joining us.", "Yasmin", "Visits", false),
        ],
      },
    },
    {
      key: "w2-p2",
      name: "Leela Rao",
      role: "Mother",
      phone: "+12025550150",
      conversation: {
        coverage: "failed",
        syncedAt: at("13T19:00"),
        messages: [
          sent("13T12:15", "We have reserved a table for the tasting.", "Yasmin"),
          incoming("13T12:17", "Thank you!"),
        ],
      },
    },
    {
      key: "w2-p3",
      name: "Dev Anand",
      role: "Planner",
      phone: "+12025550151",
      conversation: {
        coverage: "incoming-only",
        messages: [incoming("15T11:30", "Does the venue have a sound system?")],
      },
    },
  ],
];
