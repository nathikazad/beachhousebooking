// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { currentOption, plainOption, type QuoteBook, type QuoteSeed } from "../../../utils/lib/crm/quotes";
import { stubDialog } from "../ui/stubDialog";
import { QuoteOptions } from "./QuoteOptions";
import { QuoteSummary } from "./QuoteSummary";

afterEach(cleanup);

function Budget({ estimate = null, suggestions }: { estimate?: number | null; suggestions?: QuoteSeed[] }) {
  const [book, setBook] = useState<QuoteBook>();
  return (
    <>
      <input aria-label="Other draft" />
      <QuoteOptions
        book={book}
        suggestions={suggestions}
        estimate={book ? currentOption(book).amount_paise : estimate}
        onChange={setBook}
      />
      <section aria-label="Review">{book && <QuoteSummary book={book} />}</section>
    </>
  );
}

it("edits alternatives independently, leaves private drafts in place and changes selection explicitly", async () => {
  stubDialog();
  const user = userEvent.setup();
  render(<Budget />);
  await user.type(screen.getByLabelText("Other draft"), "Discuss rooms");
  await user.click(screen.getByText("+ Add option"));
  await user.type(screen.getByLabelText("Option name"), "Glass House");
  await user.type(screen.getByLabelText("Quoted amount (₹)"), "3,50,000.05");
  await user.selectOptions(screen.getByLabelText("GST"), "extra_18");
  await user.type(screen.getByLabelText("What’s included"), "Valet");
  await user.click(screen.getByText("+ Add extra"));
  await user.type(screen.getByLabelText("Extra 1"), "Room");
  await user.type(screen.getByLabelText("Price 1 (₹)"), "1.05");
  await user.type(screen.getByLabelText("Refundable deposit quoted (₹)"), "0");
  await user.type(screen.getByLabelText("Refundable deposit terms"), "Return after inspection");
  await user.click(screen.getByText("Done"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect((screen.getByLabelText("Other draft") as HTMLInputElement).value).toBe("Discuss rooms");
  const summary = within(screen.getByLabelText("Review"));
  expect(summary.getByText("Room · ₹1.05")).toBeTruthy();
  expect(summary.getByText("₹0 · Return after inspection")).toBeTruthy();
  await user.click(screen.getByText("+ Add option"));
  await user.type(screen.getByLabelText("Option name"), "Lawn");
  await user.type(screen.getByLabelText("Quoted amount (₹)"), "0");
  await user.click(screen.getByText("Done"));
  await user.click(screen.getByRole("button", { name: /Lawn · ₹0/ }));
  await user.type(screen.getByLabelText("Quoted amount (₹)"), ".25");
  await user.click(screen.getByText("Done"));
  expect(summary.getByText("₹3,50,000.05 · 18% GST extra")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Make Lawn current" }));
  expect(summary.getByText("₹0.25 · GST unknown")).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /Lawn · ₹0.25/ }));
  await user.click(screen.getByRole("button", { name: /Glass House · ₹/ }));
  expect((screen.getByLabelText("Price 1 (₹)") as HTMLInputElement).value).toBe("1.05");
  await user.click(screen.getByText("Remove"));
  await user.click(screen.getByText("Cancel"));
  expect(summary.getByText("Room · ₹1.05")).toBeTruthy();
});

it("opens the quoted amount and discards Back and Escape without promoting a draft", async () => {
  stubDialog();
  const user = userEvent.setup();
  render(<Budget estimate={105} />);
  const trigger = screen.getByText("₹1.05 · Quote details");
  await user.click(trigger);
  expect((screen.getByLabelText("Quoted amount (₹)") as HTMLInputElement).value).toBe("1.05");
  await user.click(screen.getByLabelText("Back"));
  expect(document.activeElement).toBe(trigger);
  await user.click(trigger);
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByText("+ Add option"));
  await user.type(screen.getByLabelText("Quoted amount (₹)"), "1.15");
  await user.click(screen.getByText("Done"));
  expect(screen.getByText("₹1.05 · GST unknown")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Option 2 · ₹1.15/ })).toBeTruthy();
});

it("returns to the tapped quote action even when the tap leaves focus on another field", () => {
  stubDialog();
  render(<Budget estimate={105} />);
  const tap = (opener: HTMLElement) => {
    screen.getByLabelText("Other draft").focus();
    // Some browsers do not focus a button on tap.
    fireEvent.click(opener);
  };
  const add = screen.getByText("+ Add option");
  tap(add);
  fireEvent.click(screen.getByText("Cancel"));
  expect(document.activeElement).toBe(add);

  const details = screen.getByText("₹1.05 · Quote details");
  tap(details);
  fireEvent.click(screen.getByLabelText("Back"));
  expect(document.activeElement).toBe(details);
  tap(details);
  fireEvent.click(screen.getByText("Done"));
  const option = screen.getByRole("button", { name: /Original estimate · ₹1.05/ });
  expect(document.activeElement).toBe(option);
  tap(option);
  fireEvent.click(screen.getByText("Done"));
  expect(document.activeElement).toBe(option);
});

it("returns to the paper suggestion on cancel and focuses the new alternative on acceptance", () => {
  stubDialog();
  render(<Budget estimate={105} suggestions={[plainOption(251, "Lawn")]} />);
  const review = screen.getByText(/Review paper option 1/);
  screen.getByLabelText("Other draft").focus();
  fireEvent.click(review);
  fireEvent.click(screen.getByText("Cancel"));
  expect(document.activeElement).toBe(review);
  fireEvent.click(review);
  fireEvent.click(screen.getByText("Done"));
  expect(screen.queryByText(/Review paper option 1/)).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /Lawn · ₹2.51/ }));
  expect(screen.getByText("₹1.05 · GST unknown")).toBeTruthy();
});

it("keeps malformed prices and unnamed extras in the dialog until corrected", async () => {
  stubDialog();
  const user = userEvent.setup();
  render(<Budget />);
  await user.click(screen.getByText("+ Add option"));
  await user.click(screen.getByText("Done"));
  expect(screen.getByText("Enter the quoted amount.")).toBeTruthy();
  await user.type(screen.getByLabelText("Quoted amount (₹)"), "1.001");
  await user.type(screen.getByLabelText("Refundable deposit quoted (₹)"), "-1");
  await user.click(screen.getByText("+ Add extra"));
  await user.type(screen.getByLabelText("Price 1 (₹)"), "90071992547409.92");
  await user.click(screen.getByText("Done"));
  expect(screen.getAllByText(/Enter ₹0/)).toHaveLength(3);
  expect(screen.getByText("Name this extra or remove it.")).toBeTruthy();
});
