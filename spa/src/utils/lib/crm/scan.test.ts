import { functionInput } from "./functions";
import { newIntake } from "./intake";
import { paperQuote, startScannedIntake } from "./scanIntake";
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
    },
    {
      name: front("Dinner"),
      venues: front("Daffodil, Lawn"),
      valet: front("yes"),
      guest_count: front("15"),
    },
  ],
  prices: [{ amount: front("1,20,000.50") }, { amount: front("3.5L") }],
  quote: {},
  next_steps: [{ note: back("Send sample menu") }],
  progress: [{ notes: back("Asked for a call") }],
};

it("validates legacy schedule notes without seeding hidden values or empty functions", () => {
  const reading = parseReading(
    {
      ...form,
      functions: [
        { notes: front("Legacy") },
        { name: front("Lunch"), notes: { ...front("Maybe"), uncertain: true } },
      ],
    },
    photos,
  );
  expect(reading.functions).toEqual([{ name: front("Lunch") }]);
  expect(() =>
    parseReading(
      {
        ...form,
        pages: { front: "read", back: "unreadable" },
        inquiry: {},
        progress: [],
        next_steps: [],
        functions: [{ notes: back("Invalid page") }],
      },
      photos,
    ),
  ).toThrow("Invalid reading");
});

it("rejects retired contact fields before creating a scanned draft", () => {
  const contacts = [{ ...form.contacts[0], responsibilities: front("Menu") }];
  expect(() => parseReading({ ...form, contacts }, photos)).toThrow("Invalid reading");
});

it("retains two pages, ordered rows, provenance, zero, No, blanks and ambiguous fragments", () => {
  const result = parseReading(form, photos);
  expect(result.functions.map((f) => f.name?.raw)).toEqual(["Lunch", "Dinner"]);
  expect(result.functions[1].guest_count?.raw).toBe("15");
  expect(result.functions[0].guest_count?.raw).toBe("0");
  expect(result.functions[0].dj?.raw).toBe("no");
  expect(result.functions[0].valet).toBeUndefined();
  const draft = startScannedIntake(newIntake(new Date(), "staff"), result, 0);
  expect(draft.functions[0].choices.venues).toEqual(["Blue House", "Daffodil"]);
  expect(draft.functions[1].choices.venues).toEqual([]);
  expect(result.inquiry.budget).toEqual(back("0"));
  expect(result.prices[0].amount?.uncertain).toBe(true);
  expect(needsCheck("amount", result.prices[0].amount!)).toBe(true);
  for (const field of [
    result.inquiry.received_on,
    result.contacts[0].phone,
    result.functions[0].kitchen,
    result.functions[1].venues,
    result.functions[0].event_date,
    result.prices[1].amount,
  ])
    expect(field?.uncertain).toBe(true);
  expect(form.prices[0].amount.uncertain).toBe(false);
  expect(parseScanResponse(result, photos)).toEqual(result);
  expect(() => parseScanResponse(result, { ...photos, back: 3 })).toThrow();
  expect(() => parseScanResponse({ ...result, version: 1 }, photos)).toThrow();
});

it("reads each function date on its own and keeps times only with a clear day", () => {
  const reading = parseReading({
    ...form,
    functions: [
      { name: front("Wedding"), event_date: front("2027-02-14"), start_time: front("16:00") },
      { name: front("Reception"), event_date: front("February 2027"), start_time: front("17:00") },
      { name: front("Haldi"), end_time: front("20:00") },
      { name: front("Tea"), event_date: front("2028-02") },
      { name: front("Dinner"), event_date: { ...front("2027-02"), uncertain: true } },
    ],
  }, photos);
  const draft = startScannedIntake(newIntake(new Date(), "staff"), parseScanResponse(reading, photos), 0);
  expect(draft.functions.map(functionInput)).toMatchObject([
    { event_date: "2027-02-14", event_month: null, start_time: "16:00" },
    { event_date: null, event_month: "2027-02", start_time: null },
    { event_date: null, event_month: null, end_time: null },
    { event_date: null, event_month: "2028-02" },
    { event_date: null, event_month: null },
  ]);
  expect(reading.functions[1].event_date).toEqual(front("February 2027"));
  expect(reading.functions[1].start_time).toEqual(front("17:00"));
  expect(reading.functions[2].event_date).toBeUndefined();
});

it("requires a four-digit year for month answers and a day for non-function dates", () => {
  for (const raw of ["Feb 2027", "February 2027", "2027-02", "02/2027"]) {
    expect(validReading("event_date", raw)).toBe(true);
    for (const key of ["received_on", "due_date", "date"]) expect(validReading(key, raw)).toBe(false);
  }
  for (const raw of ["Feb", "Feb 27", "2/27", "14 Feb", "? Feb 2027", "13/2027", "2027-00", "0000-02", "2027-02-29"]) {
    const result = parseReading({ ...form, functions: [{ event_date: front(raw) }] }, photos);
    expect(result.functions[0].event_date).toEqual({ ...front(raw), uncertain: true });
    expect(startScannedIntake(newIntake(new Date(), "staff"), result, 0).functions[0])
      .toMatchObject({ event_date: "", event_month: null });
  }
});

it("drops retired service notes and next steps from older readings without touching labelled answers", () => {
  const note = { ...front("How many people: 7, lower-right: yes"), uncertain: true };
  const scan = parseReading(
    {
      ...form,
      inquiry: { ...form.inquiry, next_promise: back("Call on Friday") },
      functions: [
        { guest_count: front("85"), valet: front("no"), service_notes: note },
        { service_notes: note, stay_requested: front("yes") },
      ],
    },
    photos,
  );
  expect(scan.inquiry).not.toHaveProperty("next_promise");
  expect(scan.functions[0]).not.toHaveProperty("service_notes");
  expect(scan.functions[1]).toEqual({ stay_requested: front("yes") });
  const draft = startScannedIntake(newIntake(new Date(), "staff"), scan, 0);
  expect(draft.functions[0]).toMatchObject({
    guest_count: "85",
    choices: { valet: "no", stay_requested: null },
  });
  expect(draft.functions[1]).toMatchObject({
    guest_count: "",
    choices: { valet: null, stay_requested: "yes" },
  });
  expect(draft.functions[1]).not.toHaveProperty("stays");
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
  expect(() => parseReading({ ...partial, functions: [], prices: [], contacts: [] }, photos)).toThrow();
});

it("trims raw text before validation and removes blank cells and rows without losing service answers", () => {
  const input = {
    ...form,
    inquiry: { form_number: front("  001 "), received_on: front(" 2028-02-29\n"), budget: back("  ") },
    contacts: [{ phone: front("") }, { full_name: front("  Demo  Guest "), phone: back("\t") }],
    functions: [
      { name: front(" ") },
      { name: front(" "), stay_requested: back(" unsure ") },
      { name: front(" Dinner "), dj: front(" yes "), valet: front("  ") },
    ],
    prices: [{ amount: front(" ") }, { amount: back(" 0 ") }],
    next_steps: [{ action: front(" ") }],
    progress: [{ notes: front("\n") }],
  };
  const result = parseReading(input, photos);
  expect(result.inquiry).toEqual({ received_on: front("2028-02-29") });
  expect(result.contacts).toEqual([{ full_name: front("Demo  Guest") }]);
  expect(result.functions).toEqual([
    { stay_requested: back("unsure") },
    { name: front("Dinner"), dj: front("yes") },
  ]);
  expect(result.prices).toEqual([{ amount: back("0") }]);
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
        functions: [{ name: back("\t") }],
        contacts: [],
        prices: [],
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
      inquiry: { budget: front("0"), received_on: front("2028-02-29") },
      contacts: [{ phone: front("9876543210") }],
      functions: [{ name: front("Lunch"), dj: front("no"), venues: front("Annex") }],
      prices: [{ amount: back("3.50") }],
      quote: { deposit: back("1"), gst: back("GST included") },
    },
    photos,
  );
  const { dj, venues, name } = result.functions[0];
  const terms = { ...result.quote, ...result.prices[0] };
  const clear = { ...result.inquiry, ...result.contacts[0], dj, venues, ...terms };
  for (const [key, cell] of Object.entries(clear)) {
    expect(cell?.uncertain).toBe(false);
    expect(needsCheck(key, cell!)).toBe(true);
  }
  expect(needsCheck("name", name!)).toBe(false);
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
    { functions: [{}] },
    { functions: [{ name: front("Lunch"), stays: [] }] },
    { quotes: [] },
    { price: front("0") },
    { prices: [{ amount: front("0"), name: front("Old name") }] },
    { inquiry: { estimate: front("10") } },
    { quote: undefined },
    { progress: undefined },
    { inquiry: { notes: null } },
  ])
    expect(() => parseReading({ ...form, ...patch }, photos)).toThrow();
  expect(validReading("start_time", "24:00")).toBe(false);
  expect(validReading("event_date", "2028-02-29")).toBe(true);
});

it("keeps only each function’s overnight answer and leaves missing or doubtful ticks blank", () => {
  const scan = parseReading(
    {
      ...form,
      functions: ["yes", "no", "unsure", "?", ""].map((mark, i) => ({
        name: front("Dinner " + i),
        guest_count: front(String(i)),
        venues: front("Annex"),
        ...(mark && { stay_requested: front(mark) }),
      })),
    },
    photos,
  );
  expect(parseScanResponse(scan, photos)).toEqual(scan);
  const draft = startScannedIntake(newIntake(new Date(), "staff"), scan, 0);
  expect(draft.functions.map((f) => f.choices.stay_requested)).toEqual(["yes", "no", "unsure", null, null]);
  draft.functions.map(functionInput).forEach((row, index) => {
    expect(row).toMatchObject({ guest_count: index, choices: { venues: ["Annex"] } });
    expect(row).not.toHaveProperty("stays");
  });
});

it("can suggest one clear total with terms, without adding it on import or treating a budget as a quote", () => {
  // An older reader can still send retired quote terms. They are dropped, not checked.
  const reading = parseReading(
    {
      ...form,
      inquiry: { budget: back("50000") },
      prices: [{ amount: front("0") }],
      quote: {
        gst: back("GST included"),
        deposit: front("10.05"),
        extras: back("Tea 60"),
        inclusions: front("Lunch"),
        other_terms: back("Valid until May"),
      },
    },
    photos,
  );
  expect(Object.keys(reading.quote).sort()).toEqual(["deposit", "gst", "inclusions"]);
  expect(paperQuote(reading)).toEqual({
    amount_paise: 0,
    gst: "included",
    deposit_paise: 1005,
    inclusions: "Lunch",
    revision_note: null,
  });
  const draft = startScannedIntake(newIntake(new Date(), "staff"), reading, 0);
  expect(draft.budget).toBe("50000");
  expect(draft.quote).toBeUndefined();
  expect(paperQuote({ ...reading, prices: [] })).toBeUndefined();
});

it("keeps uncertain and conflicting totals on their own pages without suggesting one, even for equal amounts", () => {
  for (const prices of [
    [{ amount: { ...front("125"), uncertain: true } }],
    [{ amount: front("1?5") }],
    [{ amount: front("125") }, { amount: back("150") }],
    [{ amount: front("125") }, { amount: back("125") }],
  ]) {
    const reading = parseReading({ ...form, prices, quote: { gst: front("Plus GST") } }, photos);
    expect(paperQuote(reading)).toBeUndefined();
    expect(reading.prices.map((p) => p.amount?.side)).toEqual(prices.map((p) => p.amount.side));
    expect(reading.prices.every((p) => p.amount?.uncertain)).toBe(true);
    if (prices.length > 1) expect(reading.quote.gst?.uncertain).toBe(true);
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
