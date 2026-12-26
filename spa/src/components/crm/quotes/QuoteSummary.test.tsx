// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type QuoteVersion } from "../../../utils/lib/crm/quoteHistory";
import { QuoteSummary } from "./QuoteSummary";

afterEach(cleanup);

const actions = { onEdit: vi.fn(), disabled: false, needsReview: false };
const legacy = {
  title: null, notes: null, extras: [], previous_version_id: null, request_id: null, event_revision: null,
  other_terms: null, deposit_terms: null,
};

it("shows the revised offer and preserves the original terms, staff note, author and India date", async () => {
  const original: QuoteVersion = {
    ...legacy,
    id: "first",
    extras: [{ name: "Chairs", price_paise: 250000 }],
    other_terms: "No fireworks",
    deposit_terms: "Refund after inspection",
    event_id: "event",
    imported_estimate: false,
    amount_paise: 12000000,
    gst: "extra_18",
    inclusions: "Seating for 100",
    deposit_paise: 1000000,
    revision_note: "Check weekend rate",
    actor_staff_id: "rep-1",
    actor: { display_name: "Priya" },
    created_at: "2026-12-17T18:35:00Z",
  };
  const current = {
    ...original,
    id: "second",
    extras: [],
    other_terms: null,
    deposit_terms: null,
    amount_paise: 13500000,
    gst: "included" as const,
    inclusions: "Seating for 120 and valet",
    deposit_paise: null,
    revision_note: "Weekend rate approved",
  };
  render(<QuoteSummary {...actions} quotes={[current]} history={[original]} />);
  expect(screen.getByRole("button", { name: "Earlier quote ₹1,35,000" })).toBeTruthy();
  expect(screen.getByText("GST included")).toBeTruthy();
  expect(screen.getByText("Seating for 120 and valet")).toBeTruthy();
  expect(screen.getByText("Weekend rate approved")).toBeTruthy();
  // Only the earlier offer, in history, quoted a deposit.
  expect(screen.getAllByText("Refundable deposit")).toHaveLength(1);

  await userEvent.click(screen.getByText("Quote history (1)"));
  const history = within(screen.getByRole("article"));
  expect(history.getByText("₹1,20,000")).toBeTruthy();
  expect(history.getByText("18% GST extra")).toBeTruthy();
  expect(history.getByText(/Priya · 18 Dec 2026,? 12:05 am IST/i)).toBeTruthy();
  expect(history.getByText("Seating for 100")).toBeTruthy();
  expect(history.getByText("Chairs · ₹2,500")).toBeTruthy();
  expect(history.getByText("No fireworks")).toBeTruthy();
  expect(history.getByText("Refund after inspection")).toBeTruthy();
  expect(history.getByText("Refundable deposit").nextElementSibling?.textContent).toBe("₹10,000");
  expect(history.getByText("Staff note").nextElementSibling?.textContent).toBe("Check weekend rate");
});

it("separates undated estimates from dated offers without implying which terms were sent", async () => {
  const imported: QuoteVersion = {
    ...legacy,
    amount_paise: 4000000, gst: null, inclusions: null, deposit_paise: null, revision_note: null,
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
  render(<QuoteSummary {...actions} quotes={[]} needsReview history={versions} />);
  await userEvent.click(screen.getByText("Quote history (2)"));
  const [dated, undated] = screen.getAllByRole("article");
  expect(dated.textContent).toMatch(/₹42,000.*Priya · 11 Dec 2026/);
  expect(undated.textContent).toContain("₹40,000");
  expect(undated.textContent).toContain("Imported estimate · Original date unknown");
  expect(undated.textContent).not.toContain("2026");
  expect(screen.getByText(/Progress updates/).textContent).toContain("prices recorded as shared");
  expect(versions[0]).toBe(imported);
});

it("keeps all independent offers visible in order with notes, including equal amounts", async () => {
  const quotes = [
    { id: "1", title: "Blue House and villa", amount_paise: 35000000 },
    { id: "2", title: "Blue House with DJ", amount_paise: 30000000, notes: "No villa" },
    { id: "3", title: "Blue House only", amount_paise: 27500000 },
    { id: "4", title: "Dance floor", amount_paise: 30000000 },
  ] as QuoteVersion[];
  render(<QuoteSummary {...actions} quotes={quotes} history={[]} />);
  const buttons = screen.getAllByRole("button");
  expect(buttons.map((b) => b.textContent?.trim())).toEqual([
    "Add quote", "Blue House and villa₹3,50,000", "Blue House with DJ₹3,00,000No villa",
    "Blue House only₹2,75,000", "Dance floor₹3,00,000",
  ]);
  await userEvent.click(buttons[2]);
  expect(actions.onEdit).toHaveBeenCalledWith(buttons[2], quotes[1]);
});
