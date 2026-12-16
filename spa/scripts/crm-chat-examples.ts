// Synthetic data for the opt-in loopback demo. The phone numbers are in
// the North American fictional 555-0100–0199 range. Never place a call.
import type { Conversation } from "../src/utils/lib/crm/whatsapp";

const at = (time: string) => "2026-12-" + time + ":00+05:30";
const incoming = (time: string, body: string, line = "Events") =>
  ({ id: time, direction: "incoming", at: at(time), body, line }) as const;
const sent = (time: string, body: string, staff = "Tejas", line = "Events", verified = true) =>
  ({ id: time, direction: "outgoing", at: at(time), staff, body, line, verified }) as const;

type Participant = { name: string; role: string; phone: string; conversation: Conversation };
export const weddings: Participant[][] = [
  [
    {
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
      name: "Nisha Shah",
      role: "Planner",
      phone: "+12025550193",
      conversation: { coverage: "complete", messages: [] },
    },
  ],
  [
    {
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
