import { plainQuote } from "./quotes";
import { describe, expect, it } from "vitest";
import {
  CrmInputError,
  normalizePhone,
  parseFollowUpChange,
  parseEvent,
  parseNotes,
  parsePricingEdit,
  parseFunctionChange,
  type CreateEvent,
} from "./contracts";

const id = "00000000-0000-4000-8000-000000000001";
const input = {
  request_id: id,
  owner_staff_id: id,
  received_on: "2026-12-17",
  channel: "call",
  contacts: [
    {
      key: "primary",
      is_primary: true,
      full_name: "Test",
      phone: "98765 43210",
    },
  ],
  functions: [{ name: "Wedding", event_date: null }],
  follow_ups: [
    {
      recipient_key: "primary",
      assignee_staff_id: id,
      action: "call",
      due_at: "2026-12-18T00:05+05:30",
    },
  ],
} satisfies CreateEvent;

function expectInvalid(parse: () => unknown, path: string) {
  expect(parse).toThrowError(
    expect.objectContaining({
      name: "CrmInputError",
      code: "invalid_input",
      path,
    }),
  );
}

describe("Function date precision", () => {
  it("preserves omitted month keys on old receipts and explicit clears on new commands", () => {
    expect(parseEvent(input).functions[0]).not.toHaveProperty("event_month");
    for (const event_month of [null, "2027-02", "2028-12"]) {
      const functions = [{ ...input.functions[0], event_month }];
      expect(parseEvent({ ...input, functions }).functions).toEqual(functions);
    }
  });

  it.each([
    { event_month: "2027-00" },
    { event_month: "0000-02" },
    { event_month: "2027-2" },
    { event_month: "2027-02-01" },
    { event_month: "2027-02", event_date: "2027-02-14" },
    { event_month: "2027-02", start_time: "09:00" },
    { event_month: "2027-02", end_time: "21:00" },
    { event_date: null, end_time: "21:00" },
    { event_date: "2027-02" },
  ])("rejects inconsistent or incomplete fresh answers %j", (fields) => {
    const functions = [{ name: "Reception", ...fields }];
    expect(() => parseEvent({ ...input, functions })).toThrow(CrmInputError);
  });
});

describe("CRM first save boundary", () => {
  it("rejects retired contact fields on intake", () => {
    const contacts = [{ ...input.contacts[0], responsibilities: "Decor" }];
    expectInvalid(() => parseEvent({ ...input, contacts }), "contacts[0]");
  });

  it("rejects retired accommodation fields on fresh functions", () => {
    expect(parseEvent(input).functions[0]).not.toHaveProperty("stays");
    expectInvalid(() => parseEvent({ ...input, functions: [{ name: "Wedding", stays: [] }] }), "functions[0]");
  });

  it.each(["9876543210", "09876543210", "91 98765 43210", "+91 (98765) 43210", "00919876543210"])(
    "normalizes %s",
    (value) => expect(normalizePhone(value)).toBe("+919876543210"),
  );
  it("accepts international mobiles", () => expect(normalizePhone("+44 7911 123456")).toBe("+447911123456"));
  it("accepts numbers that metadata cannot distinguish from a landline", () => {
    expect(normalizePhone("+1 202 555 0123")).toBe("+12025550123");
  });
  it.each([
    "",
    "junk",
    "+911234567890",
    "+9998888888888",
    "9876543210 ext 7",
    "+44 20 7946 0018",
    "+1 800 555 0123",
  ])("rejects invalid additional phone %s", (phone) => {
    expectInvalid(
      () =>
        parseEvent({
          ...input,
          contacts: [...input.contacts, { key: "other", is_primary: false, full_name: "Other", phone }],
        }),
      "contacts[1].phone",
    );
  });
  it("accepts different people with the same phone", () => {
    const other = {
      key: "other",
      is_primary: false,
      full_name: "Other",
      phone: "+919876543210",
    };
    const { contacts } = parseEvent({
      ...input,
      contacts: [...input.contacts, other],
    });
    expect(contacts.map((person) => person.phone)).toEqual([other.phone, other.phone]);
  });
  it("rejects repeated existing people regardless of UUID case", () => {
    const existing_person_id = "aaaa0000-0000-4000-8000-000000000001";
    const primary = { key: "primary", is_primary: true, existing_person_id };
    const other = {
      key: "other",
      is_primary: false,
      existing_person_id: existing_person_id.toUpperCase(),
    };
    expectInvalid(
      () => parseEvent({ ...input, contacts: [primary, other] }),
      "contacts[1].existing_person_id",
    );
  });
  it("rejects mixed contact types even when supplied as a variable", () => {
    const mixed = { ...input.contacts[0], existing_person_id: id };
    // @ts-expect-error Existing people cannot also specify new person details.
    const contacts: CreateEvent["contacts"] = [mixed];
    expectInvalid(() => parseEvent({ ...input, contacts }), "contacts[0]");
  });
  it("identifies the duplicate key and missing recipient", () => {
    const duplicate = { ...input.contacts[0], is_primary: false };
    expectInvalid(
      () => parseEvent({ ...input, contacts: [...input.contacts, duplicate] }),
      "contacts[1].key",
    );
    const follow_ups = [{ ...input.follow_ups[0], recipient_key: "missing" }];
    expectInvalid(() => parseEvent({ ...input, follow_ups }), "follow_ups[0].recipient_key");
  });
  it("trims text and turns blank optional values into null at each level", () => {
    const event = parseEvent({
      ...input,
      referral_source: "   ",
      form_number: " 002 ",
      bride_name: "  Mira  ",
      notes: " First line\nSecond line   ",
      contacts: [
        {
          ...input.contacts[0],
          full_name: "  Test ",
          relationship: " Sister ",
        },
      ],
      functions: [
        {
          name: " Wedding ",
          event_date: "",
          start_time: "  ",
          end_time: "",
          notes: "  ",
        },
      ],
      follow_ups: [{ ...input.follow_ups[0], note: "\t " }],
    });
    expect(event).toMatchObject({
      referral_source: null,
      form_number: "002",
      bride_name: "Mira",
      notes: "First line\nSecond line",
      contacts: [{ full_name: "Test", relationship: "Sister" }],
      functions: [
        {
          name: "Wedding",
          event_date: null,
          start_time: null,
          end_time: null,
          notes: null,
        },
      ],
      follow_ups: [{ note: null }],
    });
  });
  it("normalizes function times to minutes", () => {
    const functions = [{ name: "Wedding", event_date: "2027-02-14", start_time: "00:00", end_time: "23:59:00" }];
    expect(parseEvent({ ...input, functions }).functions[0]).toMatchObject({
      start_time: "00:00",
      end_time: "23:59",
    });
  });
  it.each(["1:00", "24:00", "12:60", "12:00:01", "12:00:00Z", 1200])(
    "rejects invalid function time %s",
    (start_time) => {
      const functions = [{ name: "Wedding", start_time }];
      expectInvalid(() => parseEvent({ ...input, functions }), "functions[0].start_time");
    },
  );
  it("preserves null, zero and the entered reminder instant", () => {
    const event = parseEvent({ ...input, budget_paise: 0 });
    expect(event).toStrictEqual({
      ...input,
      budget_paise: 0,
      contacts: [{ ...input.contacts[0], phone: "+919876543210" }],
    });
  });
  it("keeps existing contacts separate from new people on a second parse", () => {
    const existing = {
      key: "other",
      is_primary: false,
      existing_person_id: id,
      relationship: "  ",
    };
    const event = parseEvent({
      ...input,
      contacts: [...input.contacts, existing],
    });
    expect(event.contacts[1]).toStrictEqual({
      ...existing,
      relationship: null,
    });
    expect(parseEvent(event)).toStrictEqual(event);
  });
  it.each([
    { budget_paise: 1.5 },
    { budget_paise: "100" },
    { notes: false },
    { form_number: 42 },
    { received_on: "  " },
    { received_on: "2026-02-29" },
    { created_by: id },
    { functions: [] },
    { follow_ups: [{ ...input.follow_ups[0], due_at: "2026-12-18T00:05" }] },
    { functions: [{ name: "  " }] },
    { contacts: [{ ...input.contacts[0], full_name: " " }] },
    { contacts: [{ ...input.contacts[0], is_primary: "true" }] },
    { contacts: [{ ...input.contacts[0], is_primary: false }] },
    { contacts: [{ ...input.contacts[0], phone: 9876543210 }] },
  ])("rejects invalid input %o", (patch) => {
    expect(() => parseEvent({ ...input, ...patch })).toThrow(CrmInputError);
  });
});

describe("note edits", () => {
  it("trims an edit and only clears with explicit null", () => {
    expect(parseNotes(id, 1, "  Call back ")).toEqual({
      eventId: id,
      revision: 1,
      notes: "Call back",
    });
    expect(parseNotes(id, 2, null)).toEqual({
      eventId: id,
      revision: 2,
      notes: null,
    });
  });
  it.each([undefined, "", " \t\n", 0, false])("rejects unintended clears %s", (notes) => {
    expectInvalid(() => parseNotes(id, 1, notes), "notes");
  });
  it.each([undefined, null, "1", 0, -1, 1.5, Infinity])("rejects invalid revision %s", (revision) => {
    expectInvalid(() => parseNotes(id, revision, null), "revision");
  });
  it("requires the event UUID", () => {
    expectInvalid(() => parseNotes("bad", 1, null), "eventId");
  });
});

describe("optional reminders",()=>{
  const work_id="00000000-0000-4000-8000-000000000002";
  const base={event_id:id,revision:1,request_id:id};
  const item={task:"Check menus",due_at:"2099-12-18T10:30+05:30"};
  it("accepts zero work and preserves absent and empty legacy arrays for receipts",()=>{
    const {follow_ups,...draft}=input;
    expect(parseEvent(draft)).not.toHaveProperty("follow_ups");
    expect(parseEvent({...draft,follow_ups:[]})).toHaveProperty("follow_ups",[]);
    expect(parseEvent(input).follow_ups?.[0]).toMatchObject(follow_ups[0]);
  });
  it("accepts a simple task without a recipient, action or assignee",()=>{
    const command={...base,operation:"add",item};
    expect(parseFollowUpChange(command)).toEqual(command);
    for(const extra of [{task:" \u200b "},{assignee_staff_id:id},{action:"call"},{recipient_contact_id:id},{note:"Old form"},{due_at:"2026-12-18T11:00"},{due_at:"2099-02-31T11:00Z"}]){
      expect(()=>parseFollowUpChange({...command,item:{...item,...extra}})).toThrow(CrmInputError);
    }
    expect(()=>parseFollowUpChange({...command,operation:"edit"})).toThrow(CrmInputError);
  });
  it.each(["delete","restore","complete","reopen"])("accepts %s without creating replacement work",operation=>{
    const command={...base,work_id,operation,item:null};
    expect(parseFollowUpChange(command)).toEqual(command);
    expect(()=>parseFollowUpChange({...command,item})).toThrow(CrmInputError);
  });
});

describe("per-function choices", () => {
  const choices = {
    venues: ["Daffodil", "Annex", "Blue House"],
    dj: "yes",
    kitchen: "no",
    valet: null,
    beach_setup: "unsure",
    stay_requested: "yes",
  };
  const parse = (value: unknown) =>
    parseEvent({
      ...input,
      functions: [{ name: "Sangeet", notes: "Schedule", choices: value }, { name: "Wedding" }],
    }).functions;

  it("canonicalizes venue order without changing legacy functions, answers or schedule notes", () => {
    expect(parse(choices)).toEqual([
      {
        name: "Sangeet",
        notes: "Schedule",
        choices: { ...choices, venues: ["Blue House", "Annex", "Daffodil"] },
      },
      { name: "Wedding" },
    ]);
  });

  it.each([
    null,
    {},
    { ...choices, venues: ["Annex", "Annex"] },
    { ...choices, venues: ["Bluehouse"] },
    { ...choices, venues: [null] },
    { ...choices, dj: false },
    { ...choices, valet: undefined },
    { ...choices, function_id: id },
  ])("rejects an invalid or incomplete set of choices", (value) => {
    expect(() => parse(value)).toThrow(CrmInputError);
  });
});

describe("intake photo selection", () => {
  it("keeps the exact reviewed versions and leaves manual requests unchanged", () => {
    const photos = { draft_id: id, front: 2, back: 1 };
    expect(parseEvent({ ...input, photos }).photos).toEqual(photos);
    expect(parseEvent(input)).not.toHaveProperty("photos");
    expectInvalid(() => parseEvent({ ...input, photos: { draft_id: id } }), "photos");
  });
  it.each([
    {},
    { front: 0 },
    { front: 1.5 },
    { back: "1" },
    { front: 1, extra: 2 },
    { front: 1, draft_id: "bad" },
  ])("rejects empty or invalid photo selections", (selection) => {
    expect(() => parseEvent({ ...input, photos: { draft_id: id, ...selection } })).toThrow(CrmInputError);
  });
});

describe("event pricing", () => {
  const answers = {
    budget_paise: null,
  };
  const edit = { eventId: id, revision: 1, ...answers };
  it("accepts one complete quote, without a second writable price or package identity", () => {
    const quote = plainQuote(105);
    expect(parseEvent({ ...input, quote }).quote).toEqual(quote);
    expect(parsePricingEdit({ ...edit, quote }).quote).toEqual(quote);
    for (const retired of [{ quotes: {} }, { estimate_paise: 0 }, { estimate_option_id: id }]) {
      expectInvalid(() => parsePricingEdit({ ...edit, quote, ...retired }), "input");
      expectInvalid(() => parseEvent({ ...input, quote, ...retired }), "input");
    }
  });
  it("keeps the explicit quote confirmation and rejects coerced answers", () => {
    const quote = plainQuote(0);
    expect(parsePricingEdit({ ...edit, quote, confirm_quote: true }).confirm_quote).toBe(true);
    expectInvalid(() => parsePricingEdit({ ...edit, quote, confirm_quote: "true" }), "confirm_quote");
  });
  it("normalizes both commands and preserves omitted keys on older creates", () => {
    const normalized = { ...answers, notes: null };
    expect(parseEvent({ ...input, ...answers, notes: " " })).toMatchObject(normalized);
    expect(parsePricingEdit(edit)).toStrictEqual(edit);
    expect(parseEvent(input)).not.toHaveProperty("estimate_paise");
  });
  it("checks paise at both boundaries", () => {
    for (const value of ["100", -1, 0.01, Number.MAX_SAFE_INTEGER + 1, true]) {
      for (const [patch, path] of [
        [{ budget_paise: value }, "budget_paise"],
        [{ quote: { ...plainQuote(0), amount_paise: value } }, "quote.amount_paise"],
      ] as const) {
        expectInvalid(() => parseEvent({ ...input, ...patch }), path);
        expectInvalid(() => parsePricingEdit({ ...edit, ...patch }), path);
      }
    }
  });
  it.each(Object.keys(edit))("requires %s on deliberate edits", (key) => {
    expectInvalid(() => parsePricingEdit({ ...edit, [key]: undefined }), key);
  });
  it("rejects unrelated fields and invalid revisions", () => {
    expectInvalid(() => parsePricingEdit({ ...edit, notes: null }), "input");
    expectInvalid(() => parsePricingEdit({ ...edit, stage: "quote_sent" }), "input");
    expectInvalid(() => parsePricingEdit({ ...edit, revision: 0 }), "revision");
  });
});

// A tab opened before the retirement still sends the old answers, even when empty.
describe("older open tabs", () => {
  const oldQuote = { ...plainQuote(100000), extras: [], deposit_terms: null, other_terms: null };
  const choices = {
    venues: [],
    dj: null,
    kitchen: null,
    valet: null,
    beach_setup: null,
    stay_requested: null,
    service_notes: null,
  };
  const { follow_ups: _old, ...current } = input;

  it("saves an intake draft that carries retired answers", () => {
    const event = parseEvent({
      ...current,
      next_promise: "",
      quote: oldQuote,
      functions: [{ name: "Wedding", event_date: null, choices }],
    });
    expect(event).not.toHaveProperty("next_promise");
    expect(event.quote).toStrictEqual(plainQuote(100000));
    expect(event.functions[0].choices).not.toHaveProperty("service_notes");
  });

  it("saves a pricing edit that carries retired answers", () => {
    const edit = parsePricingEdit({ eventId: id, revision: 2, budget_paise: null, next_promise: null, quote: oldQuote });
    expect(edit).not.toHaveProperty("next_promise");
    expect(edit.quote).toStrictEqual(plainQuote(100000));
  });

  it("saves a function edit that carries service notes", () => {
    const change = parseFunctionChange({
      eventId: id,
      revision: 2,
      action: "edit",
      functionId: id,
      value: { name: "Wedding", event_date: null, start_time: null, end_time: null, guest_count: null, notes: null, choices },
    });
    expect(change.action === "edit" && change.value.choices).not.toHaveProperty("service_notes");
  });

  it("still rejects any other unknown key", () => {
    expect(() => parseEvent({ ...current, quote: { ...plainQuote(1), surprise: true } })).toThrow(CrmInputError);
    expect(() => parsePricingEdit({ eventId: id, revision: 2, budget_paise: null, surprise: 1 })).toThrow(
      CrmInputError,
    );
  });
});
