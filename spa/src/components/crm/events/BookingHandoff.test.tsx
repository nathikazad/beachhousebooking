// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { stubDialog } from "../ui/stubDialog";
import { BookingHandoff } from "./BookingHandoff";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const event = {
  stage: "quote_sent",
  revision: 1,
  estimate_paise: 850000,
  notes: "Private",
  budget_paise: 950000,
  contacts: [{ is_primary: true, person: { full_name: "Demo", phone_e164: "+919876543210" } }],
  functions: [
    {
      id: "r",
      name: "Reception",
      event_date: "2027-02-12",
      start_time: "17:00:00",
      choices: { venues: ["Annex"] },
    },
    { id: "w", name: "Wedding", event_date: "2027-02-11", guest_count: 70 },
  ],
} as unknown as EventRecord;
const props = { event, refresh: "ready" as const, onRetry: vi.fn(), onDismiss: vi.fn() };
const summary = () => screen.getByText(/Customer: Demo/).textContent!;
const copy = () => fireEvent.click(screen.getByRole("button", { name: "Copy summary" }));

it("scopes the agreed amount to the selection, independently of sent offers or estimates", async () => {
  stubDialog();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<BookingHandoff {...props} />);
  expect(screen.queryByRole("link")).toBeNull();
  const [first, second] = screen.getAllByRole("checkbox");
  fireEvent.click(second);
  expect(summary()).toContain("Venues: Annex");
  expect(summary()).toContain("Agreed quote for selected functions: Unknown");
  expect(summary()).not.toMatch(/Wedding|₹|Private/);
  const amount = screen.getByRole("textbox");
  fireEvent.change(amount, { target: { value: "-1" } });
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByText("Copy summary")).toBeNull();
  fireEvent.change(amount, { target: { value: "12,34,567.89" } });
  expect(summary()).toContain("₹12,34,567.89");
  copy();
  await screen.findByText("Summary copied");
  expect(writeText).toHaveBeenCalledWith(summary());
  fireEvent.click(first);
  expect(screen.queryByText("Summary copied")).toBeNull();
  expect(summary()).toMatch(/Wedding[\s\S]+Reception/);
  expect(summary()).not.toContain("₹");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "0" } });
  expect(summary()).toContain("₹0");
});

it("offers the remaining function only, keeping active links visible and handling no work", () => {
  stubDialog();
  const { rerender } = render(<BookingHandoff {...props} coveredFunctionIds={["r"]} />);
  expect((screen.getByRole("checkbox", { name: /Already linked/ }) as HTMLInputElement).disabled).toBe(true);
  expect(summary()).toContain("Wedding");
  expect(summary()).not.toContain("Reception");
  rerender(<BookingHandoff {...props} coveredFunctionIds={["r", "w"]} />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText(/All functions are already linked/)).toBeTruthy();
  rerender(<BookingHandoff {...props} event={{ ...event, functions: [] }} />);
  expect(screen.getByText(/Add a function/)).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});

it("offers manual copy on denial and ignores late clipboard success for a different selection", async () => {
  stubDialog();
  let finish!: () => void;
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(Error())
    .mockReturnValueOnce(new Promise<void>((r) => (finish = r)));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<BookingHandoff {...props} />);
  const [first, second] = screen.getAllByRole("checkbox");
  fireEvent.click(first);
  copy();
  expect((await screen.findByRole("alert")).textContent).toContain("manually");
  expect(summary()).toContain("Wedding");
  copy();
  fireEvent.click(second);
  await act(async () => finish());
  expect(screen.queryByText("Summary copied")).toBeNull();
});
