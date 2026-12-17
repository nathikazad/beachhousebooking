import { expect, it } from "vitest";
import { prepareInquiry } from "./legacyInquiry.server";
import { plainQuote } from "./quotes";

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
function earlierOffer(amount: number, name: string) {
  const { other_terms, ...offer } = plainQuote(amount);
  return { ...offer, name, option_id: crypto.randomUUID() };
}
const first = earlierOffer(12000, "Lunch");
const selected = { ...earlierOffer(12000, "Evening"), gst: "included" };
const quotes = { current_option_id: selected.option_id, options: [first, selected] };

it("preserves the normalized receipt but only takes the explicitly selected offer into a new event", () => {
  const prepared = prepareInquiry({ ...event, quotes });
  expect(prepared.blocked).toBeUndefined();
  expect(prepared.receipt).toMatchObject({ quotes, estimate_paise: 12000 });
  expect(prepared.event.quote).toEqual({ ...plainQuote(12000), gst: "included" });
  expect(prepared.event).not.toHaveProperty("quotes");
  expect(prepared.event).not.toHaveProperty("estimate_paise");
  expect(prepareInquiry({ ...event, estimate_paise: 0 }).event.quote).toEqual(plainQuote(0));
  expect(prepareInquiry({ ...event, estimate_paise: null }).event.quote).toBeUndefined();
});

it("keeps conflicting prices, duplicate identities and unknown selections out of new writes", () => {
  for (const retired of [
    { quotes, estimate_paise: 0 },
    { quotes, quote: plainQuote(12000) },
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
  expect(prepared.event.quote?.revision_note).toBeNull();
});
