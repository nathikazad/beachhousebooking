import { expect, it } from "vitest";
import { newIntake, toInquiryCommand } from "../../../utils/lib/crm/intake";
import { parseReading } from "../../../utils/lib/crm/scan";
import { paperQuotes, startScannedIntake } from "../../../utils/lib/crm/scanIntake";
import { stayDraft } from "../../../utils/lib/crm/stays";
import { visibleChecks } from "./PaperChecks";
import { scanChecks } from "./scanChecks";

it("keeps each paper stay tied to its seeded row across skipped stays, moves, removal and Undo", () => {
  const cell = (raw: string, uncertain = false) => ({ side: "front", raw, uncertain });
  const reading = parseReading(
    {
      pages: { front: "read", back: "read" },
      inquiry: {},
      contacts: [],
      functions: [
        {
          name: cell("Lunch"),
          notes: cell("Unclear schedule", true),
          stays: [
            { property: cell("Villa?", true) },
            { guest_count: cell("0"), property: cell("Garden?", true) },
            { property: cell("Annex"), guest_count: cell("4?", true) },
          ],
        },
        { name: cell("Dinner"), stays: [{ property: cell("Annex"), guest_count: cell("6?", true) }] },
      ],
      quotes: [],
      progress: [],
      next_steps: [],
    },
    { draft_id: crypto.randomUUID(), front: 1, back: 2 },
  );
  const draft = startScannedIntake(newIntake(new Date(), crypto.randomUUID()), reading, 0);
  const lunch = draft.functions[0];
  expect(lunch.stays).toMatchObject([
    { property: "", guest_count: "0" },
    { property: "Annex", guest_count: "" },
  ]);
  const checks = scanChecks(reading, draft);
  const visible = () => visibleChecks(checks, draft);
  expect(visible().map((check) => check.group)).toEqual([
    "Paper function 1 · Lunch · Paper stay 1 · Not imported",
    "Paper function 1 · Lunch · Paper stay 2 · Draft stay 1 · Property pending",
    "Paper function 1 · Lunch · Paper stay 3 · Draft stay 2 · Annex",
    "Paper function 2 · Dinner · Paper stay 1 · Draft stay 1 · Annex",
  ]);
  const [garden, annex] = lunch.stays!;
  draft.functions.reverse();
  lunch.name = "Brunch";
  garden.property = "Garden";
  lunch.stays = [annex, garden];
  const gardenCheck = () => visible().find((check) => check.raw === "Garden?");
  expect(gardenCheck()).toMatchObject({
    id: "Paper function 1 · Stay 2/property",
    group: "Paper function 1 · Brunch · Paper stay 2 · Draft stay 2 · Garden",
  });
  lunch.stays = [annex, { ...stayDraft(), property: "Garden" }];
  expect(gardenCheck()?.group).toContain("Paper stay 2 · Removed from draft");
  expect(visible()[0].group).toContain("Paper stay 1 · Not imported");
  draft.functions.pop();
  expect(visible().map((check) => check.raw)).toEqual(["6?"]);
  draft.functions.push(lunch);
  lunch.stays = [garden, annex];
  expect(gardenCheck()?.group).toContain("Paper stay 2 · Draft stay 1 · Garden");
  expect(visible().map((check) => check.id)).toEqual(checks.map((check) => check.id));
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
        estimate: cell("35000", true),
      },
      contacts: [{ full_name: cell("Sample"), phone: cell("9876502424") }],
      functions: [
        {
          name: cell("Lunch"),
          guest_count: cell("0"),
          stay_requested: cell("yes", true),
          service_notes: cell("4?", true),
          stays: [{ property: cell("Annex"), guest_count: cell("3") }],
        },
        { name: cell("Tea"), stay_requested: cell("no", true), stays: [] },
      ],
      quotes: [{ amount: cell("5000", true), deposit: cell("2000", true), revision: cell("4500", true) }],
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
    estimate: "",
    functions: [
      {
        guest_count: "0",
        choices: { service_notes: null, stay_requested: null },
        stays: [{ property: "Annex" }],
      },
      { choices: { stay_requested: null } },
    ],
  });
  expect(paperQuotes(reading)[0]).toMatchObject({ amount_paise: null, deposit_paise: null });
  const flags = scanChecks(reading, draft).filter((item) => item.uncertain);
  expect(flags.map((item) => item.raw).sort()).toEqual(
    ["40000", "35000", "5000", "2000", "4500", "yes", "no", "4?"].sort(),
  );
  draft.functions.reverse();
  expect(visibleChecks(flags, draft).find((item) => item.raw === "4?")?.group).toContain("Lunch");
  draft.follow_ups = initial.follow_ups;
  draft.functions[1].choices.service_notes = "Two attendants";
  draft.functions[1].choices.stay_requested = "yes";
  draft.functions[0].choices.stay_requested = "no";
  const command = toInquiryCommand(draft);
  expect(command).not.toHaveProperty("form_number");
  expect(command).toMatchObject({
    budget_paise: null,
    estimate_paise: null,
    functions: [
      { name: "Tea", choices: { stay_requested: "no" } },
      {
        name: "Lunch",
        choices: { stay_requested: "yes", service_notes: "Two attendants" },
        stays: [{ property: "Annex", guest_count: 3 }],
      },
    ],
  });
  expect(command.functions[1].stays?.[0]).not.toHaveProperty("key");
  expect(command.quotes).toBeUndefined();
  expect(JSON.stringify(command)).not.toMatch(/uncertain|001\/B|4\?/);
});
