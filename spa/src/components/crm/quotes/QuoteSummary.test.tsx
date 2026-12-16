// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { quoteBook, type SavedPackage } from "../../../utils/lib/crm/quoteHistory";
import { QuoteSummary } from "./QuoteSummary";

afterEach(cleanup);

it("shows the revised offer and preserves the original terms, staff note, author and India date", async () => {
  const original: SavedPackage["versions"][number] = {
    id: "first",
    event_id: "event",
    option_id: "lawn",
    version: 1,
    name: "Lawn",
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
  const packages: SavedPackage[] = [
    {
      id: original.option_id,
      versions: [
        original,
        {
          ...original,
          id: "second",
          version: 2,
          amount_paise: 13500000,
          gst: "included",
          inclusions: "Seating for 120 and valet",
          extras: [],
          deposit_paise: null,
          deposit_terms: null,
          revision_note: "Weekend rate approved",
          actor_staff_id: "rep-2",
          actor: { display_name: "Dev" },
          created_at: "2026-12-19T09:00:00Z",
        },
      ],
    },
  ];
  render(<QuoteSummary book={quoteBook(packages, "second")!} packages={packages} />);
  expect(screen.getByText("Base quote").nextElementSibling?.textContent).toBe("₹1,20,000 · 18% GST extra");
  expect(screen.getByText("Revised price").nextElementSibling?.textContent).toBe("₹1,35,000 · GST included");
  expect(screen.getByText("Seating for 120 and valet")).toBeTruthy();
  expect(screen.getByText("Weekend rate approved")).toBeTruthy();

  await userEvent.click(screen.getByText("Previous terms (1)"));
  const history = within(screen.getByRole("article"));
  expect(history.getByText("Lawn · ₹1,20,000 · 18% GST extra")).toBeTruthy();
  expect(history.getByText(/Priya · 18 Dec 2026,? 12:05 am IST/i)).toBeTruthy();
  expect(history.getByText("Seating for 100")).toBeTruthy();
  expect(history.getByText("Valet · ₹5,000")).toBeTruthy();
  expect(history.getByText("₹10,000 · Return after inspection")).toBeTruthy();
  expect(history.getByText("Staff note").nextElementSibling?.textContent).toBe("Check weekend rate");
});
