import { functionInput } from "./functions";
import { newIntake } from "./intake";
import { startScannedIntake } from "./scanIntake";
import { expect, it } from "vitest";
import { needsCheck, parseReading, parseScanResponse, parseSelection, validReading } from "./scan";

const photos = { draft_id: crypto.randomUUID(), front: 1, back: 2 };
const front = (raw: string) => ({ raw, side: "front", uncertain: false });
const back = (raw: string) => ({ raw, side: "back", uncertain: false });
const form = {
  pages: { front: "read", back: "read" },
  inquiry: {
    form_number: front("001"),
    budget: back("0"),
    estimate: front("3,50,00"),
    received_on: front("2027-02-29"),
  },
  contacts: [{ full_name: front("Example"), phone: front("98?") }],
  functions: [
    {
      name: front("Lunch"),
      venues: front("Daffodil, Blue House"),
      event_date: front("4 Mar"),
      guest_count: front("0"),
      dj: front("no"),
      kitchen: front("?"),
      stays: [],
    },
    {
      name: front("Dinner"),
      venues: front("Daffodil, Lawn"),
      valet: front("yes"),
      stays: [{ property: front("Sample House"), guest_count: front("15") }],
    },
  ],
  quotes: [{ amount: front("1,20,000.50"), revision: front("3.5L") }],
  next_steps: [{ note: back("Send sample menu") }],
  progress: [{ notes: back("Asked for a call") }],
};

it("validates legacy schedule notes without seeding hidden values or empty functions", () => {
  const reading = parseReading({
    ...form,
    functions: [
      { notes: front("Legacy"), stays: [] },
      { name: front("Lunch"), notes: { ...front("Maybe"), uncertain: true }, stays: [] },
    ],
  }, photos);
  expect(reading.functions).toEqual([{ name: front("Lunch"), stays: [] }]);
  expect(() => parseReading({
    ...form,
    pages: { front: "read", back: "unreadable" },
    inquiry: {},
    progress: [],
    next_steps: [],
    functions: [{ notes: back("Invalid page"), stays: [] }],
  }, photos)).toThrow("Invalid reading");
});

it("rejects retired contact fields before creating a scanned draft", () => {
  const contacts = [{ ...form.contacts[0], responsibilities: front("Menu") }];
  expect(() => parseReading({ ...form, contacts }, photos)).toThrow("Invalid reading");
});

it("retains two pages, ordered rows, provenance, zero, No, blanks and ambiguous fragments", () => {
  const result = parseReading(form, photos);
  expect(result.functions.map((f) => f.name?.raw)).toEqual(["Lunch", "Dinner"]);
  expect(result.functions[1].stays[0].guest_count?.raw).toBe("15");
  expect(result.functions[0].guest_count?.raw).toBe("0");
  expect(result.functions[0].dj?.raw).toBe("no");
  expect(result.functions[0].valet).toBeUndefined();
  const draft = startScannedIntake(newIntake(new Date(), "staff"), result, 0);
  expect(draft.functions[0].choices.venues).toEqual(["Blue House", "Daffodil"]);
  expect(draft.functions[1].choices.venues).toEqual([]);
  expect(result.inquiry.budget).toEqual(back("0"));
  expect(result.quotes[0].amount?.uncertain).toBe(false);
  expect(needsCheck("amount", result.quotes[0].amount!)).toBe(true);
  for (const field of [
    result.inquiry.estimate,
    result.inquiry.received_on,
    result.contacts[0].phone,
    result.functions[0].kitchen,
    result.functions[1].venues,
    result.functions[0].event_date,
    result.quotes[0].revision,
  ])
    expect(field?.uncertain).toBe(true);
  expect(form.inquiry.estimate.uncertain).toBe(false);
  expect(parseScanResponse(result, photos)).toEqual(result);
  expect(() => parseScanResponse(result, { ...photos, back: 3 })).toThrow();
  expect(() => parseScanResponse({ ...result, version: 2 }, photos)).toThrow();
});

it("keeps ambiguous lower-right marks separate from both panels' labelled answers", () => {
  const note = { ...front("How many people: 7, lower-right: yes"), uncertain: true };
  const scan = parseReading(
    {
      ...form,
      functions: [
        { guest_count: front("85"), valet: front("no"), service_notes: note, stays: [] },
        { service_notes: note, stay_requested: front("yes"), stays: [] },
      ],
    },
    photos,
  );
  expect(scan.functions[0].service_notes).toEqual(note);
  expect(needsCheck("service_notes", scan.functions[0].service_notes!)).toBe(true);
  const draft = startScannedIntake(newIntake(new Date(), "staff"), scan, 0);
  expect(draft.functions[0]).toMatchObject({
    guest_count: "85",
    choices: { valet: "no", stay_requested: null, service_notes: null },
  });
  expect(draft.functions[1]).toMatchObject({
    guest_count: "",
    choices: { valet: null, stay_requested: "yes", service_notes: null },
  });
  expect(draft.functions[1].stays).toBeUndefined();
});

it("keeps a readable half without accepting text from an unreadable side", () => {
  const partial = {
    ...form,
    pages: { front: "read", back: "unreadable" },
    inquiry: {},
    next_steps: [],
    progress: [],
  };
  expect(parseReading(partial, photos).pages.back).toBe("unreadable");
  expect(() => parseReading({ ...form, pages: partial.pages }, photos)).toThrow();
  expect(() => parseReading({ ...partial, inquiry: { notes: back(" ") } }, photos)).toThrow();
  expect(() => parseReading({ ...partial, functions: [], quotes: [], contacts: [] }, photos)).toThrow();
});

it("trims raw text before validation and removes blank cells and rows without losing nested stays", () => {
  const input = {
    ...form,
    inquiry: { form_number: front("  001 "), received_on: front(" 2028-02-29\n"), budget: back("  ") },
    contacts: [{ phone: front("") }, { full_name: front("  Demo  Guest "), phone: back("\t") }],
    functions: [
      { name: front(" "), stays: [{ property: back("") }] },
      { name: front("\t"), stays: [{ notes: back(" ") }, { property: back("  Sample "), notes: back("") }] },
      { name: front(" Dinner "), dj: front(" yes "), valet: front("  "), stays: [] },
    ],
    quotes: [{ name: front(" "), amount: back(" 0 ") }],
    next_steps: [{ action: front(" ") }],
    progress: [{ notes: front("\n") }],
  };
  const result = parseReading(input, photos);
  expect(result.inquiry).toEqual({ received_on: front("2028-02-29") });
  expect(result.contacts).toEqual([{ full_name: front("Demo  Guest") }]);
  expect(result.functions).toEqual([
    { stays: [{ property: back("Sample") }] },
    { name: front("Dinner"), dj: front("yes"), stays: [] },
  ]);
  expect(result.quotes).toEqual([{ amount: back("0") }]);
  expect(result.next_steps).toEqual([]);
  expect(result.progress).toEqual([]);
  expect(() =>
    parseReading({ ...input, inquiry: { ...input.inquiry, unexpected: front("A") } }, photos),
  ).toThrow();
  expect(input.inquiry.form_number.raw).toBe("  001 ");
  expect(parseScanResponse(result, photos)).toEqual(result);
});

it("rejects a reading that contains only blank cells", () => {
  expect(() =>
    parseReading(
      {
        ...form,
        inquiry: { budget: front(" ") },
        functions: [{ stays: [{ notes: back("\t") }] }],
        contacts: [],
        quotes: [],
        next_steps: [],
        progress: [],
      },
      photos,
    ),
  ).toThrow();
});

it("flags legible sensitive fields for staff review while keeping clear answers usable", () => {
  const result = parseReading(
    {
      ...form,
      inquiry: { budget: front("0"), estimate: front("0.01"), received_on: front("2028-02-29") },
      contacts: [{ phone: front("9876543210") }],
      functions: [{ name: front("Lunch"), dj: front("no"), venues: front("Annex"), stays: [] }],
      quotes: [
        {
          amount: back("3.50"),
          deposit: back("1"),
          gst: back("GST included"),
          extras: back("Coffee ₹50"),
          revision: { ...back("3.5"), uncertain: true },
        },
      ],
    },
    photos,
  );
  const { dj, venues, name } = result.functions[0];
  const { revision, ...terms } = result.quotes[0];
  const clear = { ...result.inquiry, ...result.contacts[0], dj, venues, ...terms };
  for (const [key, cell] of Object.entries(clear)) {
    expect(cell?.uncertain).toBe(false);
    expect(needsCheck(key, cell!)).toBe(true);
  }
  expect(needsCheck("name", name!)).toBe(false);
  expect(revision?.uncertain).toBe(true);
  expect(needsCheck("revision", revision!)).toBe(true);
});

it("rejects malformed, excessive or unrecognized data and non-versioned selections", () => {
  for (const input of [
    {},
    null,
    { ...photos, back: 0 },
    { ...photos, front: "1" },
    { ...photos, token: "x" },
  ])
    expect(() => parseSelection(input)).toThrow();
  for (const patch of [
    { contacts: [{}] },
    { owner: "test" },
    { inquiry: { phone: front("test") } },
    { contacts: [{ phone: { ...front("test"), uncertain: "false" } }] },
    { contacts: [{ phone: { ...front(" "), extra: "" } }] },
    { contacts: [{ phone: { ...front(""), side: "other" } }] },
    { contacts: [{ phone: { raw: "", side: "front" } }] },
    { functions: [{ stays: [{ extra: front("") }] }] },
    { functions: [{ stays: [{ notes: { ...front(""), raw: null } }] }] },
    { inquiry: { notes: { ...front(""), raw: 0 } } },
    { inquiry: { notes: { ...front(""), raw: false } } },
    { inquiry: { notes: { ...front(""), raw: [] } } },
    { inquiry: { notes: front("x".repeat(2001)) } },
    { functions: Array(13).fill(form.functions[0]) },
    { functions: [{ name: front("sample") }] },
    { progress: undefined },
    { inquiry: { notes: null } },
  ])
    expect(() => parseReading({ ...form, ...patch }, photos)).toThrow();
  expect(validReading("start_time", "24:00")).toBe(false);
  expect(validReading("event_date", "2028-02-29")).toBe(true);
});

it("keeps stays with their own function without inferring a request or choosing conflicting dates", () => {
  const scan = parseReading(
    {
      ...form,
      functions: [
        {
          name: front("Dinner"),
          stay_requested: front("yes"),
          stays: [
            {
              property: front("Annex"),
              guest_count: front("0"),
              arrival_date: front("2028-03-01"),
              departure_date: front("2028-02-29"),
              notes: back("Ground floor"),
            },
            {
              property: front("Glass House"),
              arrival_date: front("2028-02-29"),
              departure_date: front("2028-02-29"),
              arrival_time: front("18:00"),
              departure_time: front("17:59"),
            },
            { guest_count: front("?") },
          ],
        },
        ...["no", "unsure", "?", ""].map((mark) => ({
          name: front("Dinner"),
          ...(mark && { stay_requested: front(mark) }),
          stays: [{ property: front("Second"), arrival_time: front("23:00"), departure_time: back("06:05") }],
        })),
      ],
    },
    photos,
  );
  const [first, second] = scan.functions[0].stays;
  expect(first.arrival_date).toEqual({ ...front("2028-03-01"), uncertain: true });
  expect(first.departure_date?.uncertain).toBe(true);
  expect(second.arrival_time?.uncertain).toBe(true);
  expect(second.departure_time?.uncertain).toBe(true);
  expect(parseScanResponse(scan, photos)).toEqual(scan);
  const draft = startScannedIntake(newIntake(new Date(), "staff"), scan, 0);
  expect(draft.functions.map((f) => f.choices.stay_requested)).toEqual(["yes", "no", "unsure", null, null]);
  const rows = draft.functions.flatMap((f) => f.stays ?? []);
  expect(new Set(rows.map((r) => r.key)).size).toBe(6);
  const [active, ...inactive] = draft.functions.map(functionInput);
  expect(active.stays).toMatchObject([
    { property: "Annex", guest_count: 0, arrival_date: null, departure_date: null, notes: "Ground floor" },
    {
      property: "Glass House",
      arrival_date: "2028-02-29",
      departure_date: "2028-02-29",
      arrival_time: null,
      departure_time: null,
    },
  ]);
  for (const fn of inactive) {
    expect(fn.stays).toMatchObject([{ property: "Second", arrival_time: "23:00", departure_time: "06:05" }]);
  }
});

it("preserves explicit channel and referral evidence and never guesses a call from discovery", () => {
  const initial = newIntake(new Date(), "staff");
  const source = front("Google");
  const seed = (inquiry: object) =>
    startScannedIntake(initial, parseReading({ ...form, inquiry }, photos), 0);
  expect(seed({ referral_source: source })).toMatchObject({ channel: "other", referral_source: "Google" });
  expect(seed({ channel: front("whatsapp"), referral_source: source })).toMatchObject({
    channel: "whatsapp",
    referral_source: "Google",
  });
  expect(seed({ referral_source: { ...source, uncertain: true } })).toMatchObject({
    channel: null,
    referral_source: null,
  });
});
