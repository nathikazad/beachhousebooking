import { expect, it } from "vitest";
import { prepareInquiry } from "./legacyInquiry.server";

const id = crypto.randomUUID();
const event = {
  request_id: crypto.randomUUID(),
  owner_staff_id: id,
  received_on: "2026-12-17",
  channel: "call",
  contacts: [{ key: "rep", is_primary: true, full_name: "Demo", phone: "98765 43210" }],
  functions: [{ name: "Dinner" }],
  follow_ups: [
    { recipient_key: "rep", assignee_staff_id: id, action: "call", due_at: "2027-03-01T11:00+05:30" },
  ],
};
function plainQuote(amount_paise: number) {
  return { amount_paise, gst: null, deposit_paise: null, inclusions: null, revision_note: null };
}

// The previous editor's rows carried optional extras and deposit terms, never other terms.
function earlierOffer(amount: number, name: string) {
  return { ...plainQuote(amount), extras: [], deposit_terms: null, name, option_id: crypto.randomUUID() };
}
const first = earlierOffer(12000, "Lunch");
const selected = { ...earlierOffer(12000, "Evening"), gst: "included" };
const quotes = { current_option_id: selected.option_id, options: [first, selected] };

it("keeps obsolete prices only for comparing receipts, even a single offer or a zero", () => {
  const single = { ...quotes, options: [selected] };
  for (const [fields, receipt] of [
    [{ quotes: single }, { quotes: single, estimate_paise: 12000 }],
    [{ estimate_paise: 0 }, { estimate_paise: 0 }],
    [
      { quote: { ...plainQuote(20), inclusions: "", extras: [], other_terms: "", deposit_terms: "" } },
      { quote: plainQuote(20) },
    ],
  ]) {
    const prepared = prepareInquiry({ ...event, ...fields });
    expect(prepared.blocked).toBe("quote");
    expect(prepared.receipt).toMatchObject(receipt);
    expect(prepared.event).not.toHaveProperty("quote");
    expect(prepared.event).not.toHaveProperty("quotes");
    expect(prepared.event).not.toHaveProperty("estimate_paise");
  }
});

it("preserves full old receipts but never treats a default selection as permission to discard offers", () => {
  for (const current_option_id of [first.option_id, selected.option_id]) {
    const book = { ...quotes, current_option_id };
    const result = prepareInquiry({ ...event, quotes: book });
    expect(result.receipt).toMatchObject({
      quotes: book,
      estimate_paise: 12000,
    });
    expect(result.blocked).toBe("quote");
    expect(result.event).not.toHaveProperty("quote");
  }
});

it("keeps conflicting prices, duplicate identities and unknown selections out of new writes", () => {
  for (const retired of [
    { quotes, estimate_paise: 0 },
    { quotes, quote: plainQuote(12000) },
    { estimate_paise: null },
    { estimate_paise: "12000" },
    { quotes: { options: [first, selected] } },
    { quotes: { ...quotes, options: [selected, selected] } },
    { quotes: { ...quotes, current_option_id: crypto.randomUUID() } },
    { quotes: { ...quotes, options: [{ ...selected, gst: "exempt" }] } },
  ])
    expect(prepareInquiry({ ...event, ...retired }).blocked).toBe("quote");
});

it("keeps the original fingerprint inputs together for an old receipt, excluding them from writes", () => {
  const prepared = prepareInquiry({
    ...event,
    quotes,
    contacts: [{ ...event.contacts[0], responsibilities: " Music " }],
    functions: [{ name: "Dinner", stays: [{ property: " Old ", arrival_time: "14:05:00", notes: "" }] }],
  });
  expect(prepared.blocked).toBe("functions");
  expect(prepared.receipt).toMatchObject({
    contacts: [{ phone: "+919876543210", responsibilities: "Music" }],
    quotes,
    estimate_paise: 12000,
    functions: [{ stays: [{ property: "Old", arrival_time: "14:05", notes: null }] }],
  });
  expect(JSON.stringify(prepared.event)).not.toMatch(/responsibilities|stays|quotes|Old/);
  expect(prepareInquiry({ ...event, functions: [{ name: "Dinner", stays: [] }] }).blocked).toBeUndefined();
});

it("compares the prior normalized terms even if an unselected row contained blank text", () => {
  const prepared = prepareInquiry({
    ...event,
    quotes: {
      ...quotes,
      options: [
        { ...first, deposit_terms: "" },
        { ...selected, revision_note: "" },
      ],
    },
  });
  expect(prepared.receipt.quotes).toEqual(quotes);
  expect(prepared.blocked).toBe("quote");
  expect(prepared.event).not.toHaveProperty("quote");
});

it("normalizes an old receipt even when the current editor cannot import its terms", () => {
  const old = {
    ...selected,
    gst: "retired",
    inclusions: "",
    revision_note: "",
  };
  const result = prepareInquiry({
    ...event,
    quotes: { ...quotes, options: [old] },
  });
  expect(result.blocked).toBe("quote");
  expect(result.receipt).toMatchObject({
    estimate_paise: 12000,
    quotes: {
      ...quotes,
      options: [{ ...old, inclusions: null, revision_note: null }],
    },
  });
});
