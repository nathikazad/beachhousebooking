import { expect, it } from "vitest";
import { newIntake, toInquiryCommand } from "../../../utils/lib/crm/intake";
import { parseReading } from "../../../utils/lib/crm/scan";
import { paperQuote, startScannedIntake } from "../../../utils/lib/crm/scanIntake";
import { visibleChecks } from "./PaperChecks";
import { scanChecks } from "./scanChecks";

it("keeps checks with their function after edits, moves, removal and Undo", () => {
  const cell = (raw: string, uncertain = false) => ({ side: "front", raw, uncertain });
  const reading = parseReading(
    {
      pages: { front: "read", back: "read" },
      inquiry: {},
      contacts: [],
      prices: [],
      quote: {},
      progress: [],
      next_steps: [],
      functions: [
        { name: cell("Lunch"), notes: cell("Old schedule", true), stay_requested: cell("yes") },
        { name: cell("Dinner"), stay_requested: cell("no") },
      ],
    },
    { draft_id: crypto.randomUUID(), front: 1, back: 2 },
  );
  const draft = startScannedIntake(newIntake(new Date(), crypto.randomUUID()), reading, 0);
  const lunch = draft.functions[0];
  const checks = scanChecks(reading, draft);
  const visible = () => visibleChecks(checks, draft);
  expect(visible().filter((check) => check.field === "Date").map((check) => [check.group, check.raw])).toEqual([
    ["Paper function 1 · Lunch", "No date read"],
    ["Paper function 2 · Dinner", "No date read"],
  ]);
  expect(visible().filter((check) => check.field === "Overnight stay").map((check) => check.group)).toEqual([
    "Paper function 1 · Lunch",
    "Paper function 2 · Dinner",
  ]);
  draft.functions.reverse();
  lunch.name = "Brunch";
  expect(visible()[0]).toMatchObject({
    id: "Paper function 1/stay_requested",
    field: "Overnight stay",
    group: "Paper function 1 · Brunch",
    raw: "yes",
  });
  draft.functions.pop();
  expect(visible().map((item) => item.raw)).toEqual(["no", "No date read"]);
  draft.functions.push(lunch);
  expect(visible().map((item) => item.id)).toEqual(checks.map((item) => item.id));
});

it("keeps ambiguous annotations for comparison without copying any to the event", () => {
  const cell = (raw: string, uncertain = false) => ({ side: "front", raw, uncertain });
  const reading = parseReading(
    {
      pages: { front: "read", back: "read" },
      inquiry: {
        channel: cell("call"),
        received_on: cell("2027-01-10"),
        form_number: cell("001/B", true),
        budget: cell("40000", true),
      },
      contacts: [{ full_name: cell("Sample"), phone: cell("9876502424") }],
      functions: [
        {
          name: cell("Lunch"),
          guest_count: cell("0"),
          stay_requested: cell("yes", true),
          start_time: cell("4?", true),
        },
        { name: cell("Tea"), stay_requested: cell("no", true) },
      ],
      prices: ["35000", "5000", "4500"].map((raw) => ({ amount: cell(raw) })),
      quote: { deposit: cell("2000") },
      progress: [],
      next_steps: [],
    },
    { draft_id: crypto.randomUUID(), front: 1, back: 2 },
  );
  const initial = newIntake(new Date(), crypto.randomUUID());
  const draft = startScannedIntake(initial, reading, 0);
  expect(draft).toMatchObject({
    request_id: initial.request_id,
    budget: "",
    functions: [
      {
        guest_count: "0",
        choices: { stay_requested: null },
      },
      { choices: { stay_requested: null } },
    ],
  });
  expect(paperQuote(reading)).toBeUndefined();
  const flags = scanChecks(reading, draft).filter((item) => item.uncertain);
  expect(flags.map((item) => item.raw).sort()).toEqual(
    ["40000", "35000", "5000", "2000", "4500", "yes", "no", "4?"].sort(),
  );
  draft.functions.reverse();
  expect(visibleChecks(flags, draft).find((item) => item.raw === "4?")?.group).toContain("Lunch");
  draft.functions[1].choices.stay_requested = "yes";
  draft.functions[0].choices.stay_requested = "no";
  const command = toInquiryCommand(draft);
  expect(command).not.toHaveProperty("form_number");
  expect(command).toMatchObject({
    budget_paise: null,
    functions: [
      { name: "Tea", choices: { stay_requested: "no" } },
      {
        name: "Lunch",
        choices: { stay_requested: "yes" },
      },
    ],
  });
  expect(command.functions[1]).not.toHaveProperty("stays");
  expect(command.quote).toBeUndefined();
  expect(JSON.stringify(command)).not.toMatch(/uncertain|001\/B|4\?/);
});
