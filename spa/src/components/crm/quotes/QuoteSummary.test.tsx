// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type QuoteVersion } from "../../../utils/lib/crm/quoteHistory";
import { plainQuote } from "../../../utils/lib/crm/quotes";
import { QuoteSummary } from "./QuoteSummary";

afterEach(cleanup);

it("shows the revised offer and preserves the original terms, staff note, author and India date", async () => {
  const original: QuoteVersion = {
    id: "first",
    event_id: "event",
    imported_estimate: false,
    other_terms: "Valid until Friday",
    amount_paise: 12000000,
    gst: "extra_18",
    inclusions: "Seating for 100",
    extras: [{ name: "Valet", price_paise: 500000 }],
    deposit_paise: 1000000,
    deposit_terms: "Return after inspection",
    revision_note: "Check weekend rate",
    actor_staff_id: "rep-1",
    actor: { display_name: "Priya" },
    created_at: "2026-12-17T18:35:00Z",
  };
  const current = {
    ...original,
    amount_paise: 13500000,
    gst: "included" as const,
    inclusions: "Seating for 120 and valet",
    extras: [],
    deposit_paise: null,
    deposit_terms: null,
    other_terms: null,
    revision_note: "Weekend rate approved",
  };
  render(<QuoteSummary quote={current} history={[original]} />);
  expect(screen.getByText("Quoted amount").nextElementSibling?.textContent).toBe("₹1,35,000 · GST included");
  expect(screen.getByText("Seating for 120 and valet")).toBeTruthy();
  expect(screen.getByText("Weekend rate approved")).toBeTruthy();

  await userEvent.click(screen.getByText("Quote history (1)"));
  const history = within(screen.getByRole("article"));
  expect(history.getByText("₹1,20,000 · 18% GST extra")).toBeTruthy();
  expect(history.getByText(/Priya · 18 Dec 2026,? 12:05 am IST/i)).toBeTruthy();
  expect(history.getByText("Seating for 100")).toBeTruthy();
  expect(history.getByText("Valet · ₹5,000")).toBeTruthy();
  expect(history.getByText("₹10,000 · Return after inspection")).toBeTruthy();
  expect(history.getByText("Valid until Friday")).toBeTruthy();
  expect(history.getByText("Staff note").nextElementSibling?.textContent).toBe("Check weekend rate");
});

it("separates undated estimates from dated offers without implying which terms were sent", async () => {
  const imported: QuoteVersion = {
    ...plainQuote(4000000),
    id: "import",
    event_id: "event",
    imported_estimate: true,
    actor_staff_id: null,
    actor: null,
    created_at: "2026-12-17T18:35:00Z",
  };
  const offer = {
    ...imported,
    id: "offer",
    amount_paise: 4200000,
    imported_estimate: false,
    actor_staff_id: "rep",
    actor: { display_name: "Priya" },
    created_at: "2026-12-10T18:35:00Z",
  };
  const versions = [imported, offer];
  render(<QuoteSummary needsReview history={versions} />);
  await userEvent.click(screen.getByText("Quote history (2)"));
  const [dated, undated] = screen.getAllByRole("article");
  expect(dated.textContent).toMatch(/₹42,000.*Priya · 11 Dec 2026/);
  expect(undated.textContent).toContain("₹40,000");
  expect(undated.textContent).toContain("Imported estimate · Original date unknown");
  expect(undated.textContent).not.toContain("2026");
  expect(screen.getByText(/Progress updates/).textContent).toContain("never have been current");
  expect(versions[0]).toBe(imported);
});
