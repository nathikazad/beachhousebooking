// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { plainQuote, type Quote } from "../../../utils/lib/crm/quotes";
import { stubDialog } from "../ui/stubDialog";
import { QuoteField } from "./QuoteField";
import { QuoteSummary } from "./QuoteSummary";

afterEach(cleanup);

function Budget({ suggestion }: { suggestion?: Quote }) {
  const [quote, setQuote] = useState<Quote>();
  return (
    <>
      <input aria-label="Other draft" />
      <QuoteField quote={quote} suggestion={suggestion} onChange={setQuote} guardTap={() => {}} />
      <section aria-label="Review">
        <QuoteSummary quote={quote} />
      </section>
    </>
  );
}

const amount = "Quoted amount (₹)";
const dialog = () => within(screen.getByRole("dialog", { name: "Quote details" }));
const review = () => within(screen.getByRole("region", { name: "Review" }));

it("keeps the first keystroke, follows the decimal keyboard and edits one event quote", async () => {
  stubDialog();
  render(<Budget />);
  const user = userEvent.setup();
  const first = screen.getByLabelText(amount);
  expect(first.getAttribute("inputmode")).toBe("decimal");
  await user.type(first, "3");
  const price = dialog().getByLabelText<HTMLInputElement>(amount);
  expect(document.activeElement).toBe(price);
  expect(price.value).toBe("3");
  await user.keyboard("25.05");
  expect(price.value).toBe("325.05");
  expect(price.inputMode).toBe("decimal");
  await user.selectOptions(dialog().getByLabelText("GST"), "extra_18");
  await user.type(dialog().getByLabelText("What’s included"), "Dinner");
  await user.click(dialog().getByText("+ Add extra"));
  await user.type(dialog().getByLabelText("Extra 1"), "Lights");
  await user.type(dialog().getByLabelText("Price 1 (₹)"), "0");
  await user.click(dialog().getByText("+ Add extra"));
  await user.type(dialog().getByLabelText("Extra 2"), "Tea");
  await user.type(dialog().getByLabelText("Refundable deposit quoted (₹)"), "100");
  await user.type(dialog().getByLabelText("Refundable deposit terms"), "Refund at checkout");
  await user.type(dialog().getByLabelText("Other terms"), "Before Friday");
  await user.click(dialog().getByText("Save"));
  const row = screen.getByRole("button", { name: /₹325.05/ });
  expect(document.activeElement).toBe(row);
  expect(review().getByText("₹325.05 · 18% GST extra")).toBeTruthy();
  expect(review().getByText("Lights · ₹0, Tea · Price unknown")).toBeTruthy();
  expect(review().getByText("₹100 · Refund at checkout")).toBeTruthy();
  expect(review().getByText("Before Friday")).toBeTruthy();
  await user.click(row);
  await user.clear(dialog().getByLabelText(amount));
  await user.type(dialog().getByLabelText(amount), "500");
  await user.click(dialog().getByText("Done"));
  expect(review().getByText("₹500 · 18% GST extra")).toBeTruthy();
  expect(screen.queryByText(/₹325.05/)).toBeNull();
  expect(screen.queryByText(/Add option|Option name/)).toBeNull();
});

it("discards Back, Cancel and Escape, restoring focus and the previous draft", async () => {
  stubDialog();
  render(<Budget />);
  const user = userEvent.setup();
  const initial = screen.getByLabelText(amount);
  await user.type(initial, "1");
  await user.click(dialog().getByRole("button", { name: "Back" }));
  expect(document.activeElement).toBe(initial);
  expect(review().getByText("Not quoted yet")).toBeTruthy();
  await user.type(initial, "2");
  await user.click(dialog().getByText("Save"));
  const row = screen.getByRole("button", { name: /₹2/ });
  for (const action of ["Cancel", "Escape"]) {
    screen.getByLabelText("Other draft").focus();
    fireEvent.click(row);
    await user.type(dialog().getByLabelText(amount), "00");
    if (action === "Escape") fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
    else await user.click(dialog().getByText("Cancel"));
    expect(document.activeElement).toBe(row);
    expect(review().getByText("₹2 · GST unknown")).toBeTruthy();
  }
});

it("returns to a paper suggestion after Cancel and only keeps checked terms on Done", async () => {
  stubDialog();
  const user = userEvent.setup();
  render(<Budget suggestion={{ ...plainQuote(12000), inclusions: "Welcome drink" }} />);
  const trigger = screen.getByRole("button", { name: /Check ₹120/ });
  fireEvent.click(trigger);
  expect(dialog().getByDisplayValue("Welcome drink")).toBeTruthy();
  await user.click(dialog().getByText("Cancel"));
  expect(document.activeElement).toBe(trigger);
  expect(review().getByText("Not quoted yet")).toBeTruthy();
  await user.click(trigger);
  await user.click(dialog().getByText("Done"));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /₹120/ }));
  expect(review().getByText("Welcome drink")).toBeTruthy();
});

it("keeps malformed prices and unnamed extras in the dialog until corrected", async () => {
  stubDialog();
  const user = userEvent.setup();
  render(<Budget />);
  fireEvent.change(screen.getByLabelText(amount), { target: { value: "-4" } });
  await user.click(dialog().getByText("+ Add extra"));
  await user.type(dialog().getByLabelText("Price 1 (₹)"), "1.999");
  await user.type(dialog().getByLabelText("Refundable deposit quoted (₹)"), "2.678");
  await user.click(dialog().getByText("Save"));
  expect(dialog().getAllByText(/Enter ₹0/)).toHaveLength(3);
  expect(dialog().getByText("Name this extra or remove it.")).toBeTruthy();
  await user.clear(dialog().getByLabelText(amount));
  await user.click(dialog().getByText("Save"));
  expect(dialog().getByText("Enter the quoted amount.")).toBeTruthy();
  await user.type(dialog().getByLabelText(amount), "0");
  await user.clear(dialog().getByLabelText("Refundable deposit quoted (₹)"));
  await user.click(dialog().getByRole("button", { name: "Remove extra 1" }));
  await user.click(dialog().getByText("Save"));
  expect(review().getByText("₹0 · GST unknown")).toBeTruthy();
});
