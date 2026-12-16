// @vitest-environment jsdom
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { stubDialog } from "../ui/stubDialog";
import { stayDraft, type StayAnswer } from "../../../utils/lib/crm/stays";
import { StayEditor, StaySummary } from "./StayEditor";

beforeEach(stubDialog);
afterEach(cleanup);

const base = { name: "Reception", eventDate: "2027-02-14", answer: "yes" as const };
const original = stayDraft({ property: "Blue House", guest_count: 15, notes: "Family" });

function FunctionEdit() {
  const [details, setDetails] = useState({ answer: "yes" as StayAnswer, stays: [original] });
  return (
    <>
      <StayEditor {...base} {...details} onDone={setDetails} />
      <StaySummary answer="yes" stays={[stayDraft({ property: "Other house", guest_count: 6 })]} />
    </>
  );
}

it("edits a copy, preserves other stays and shows each property's own guests", async () => {
  const user = userEvent.setup();
  render(<FunctionEdit />);
  await user.click(screen.getByText("Edit stay details"));
  expect(screen.getByText(/Reception · 14 Feb 2027/)).toBeTruthy();
  await user.click(screen.getByText("Add another property"));
  const second = within(screen.getByRole("group", { name: "Stay 2" }));
  expect(document.activeElement).toBe(second.getByLabelText("How many people?"));
  await user.type(second.getByLabelText("How many people?"), "8");
  await user.type(second.getByLabelText("Property"), "Glass House");
  await user.click(screen.getByLabelText("Unsure"));
  expect(screen.queryByLabelText("Property")).toBeNull();
  await user.click(screen.getByLabelText("Yes"));
  await user.click(screen.getByText("Done"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("Blue House · 15 guests")).toBeTruthy();
  expect(screen.getByText("Glass House · 8 guests")).toBeTruthy();
  await user.click(screen.getByText("Edit stay details"));
  await user.click(screen.getByLabelText("Remove stay 1"));
  await user.clear(screen.getByLabelText("Property"));
  await user.click(screen.getByLabelText("Back"));
  expect(screen.getByText("Blue House · 15 guests")).toBeTruthy();
  expect(screen.getByText("Glass House · 8 guests")).toBeTruthy();
  expect(screen.getByText("Other house · 6 guests")).toBeTruthy();
});

it("keeps edits local on Escape and sends hidden details on Done", async () => {
  const user = userEvent.setup();
  const onDone = vi.fn();
  const view = render(<StayEditor {...base} stays={[original]} onDone={onDone} />);
  await user.click(screen.getByText("Edit stay details"));
  await user.clear(screen.getByLabelText("Stay notes"));
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(onDone).not.toHaveBeenCalled();
  await user.click(screen.getByText("Edit stay details"));
  await user.click(screen.getByLabelText("No"));
  await user.click(screen.getByText("Done"));
  expect(onDone).toHaveBeenCalledWith({ answer: "no", stays: [original] });
  for (const answer of ["no", "unsure", null] as const) {
    view.rerender(<StayEditor {...base} answer={answer} stays={[original]} onDone={onDone} />);
    expect(screen.queryByText(/Blue House/)).toBeNull();
    expect(screen.getByText(/Stay details kept/)).toBeTruthy();
  }
});

it("focuses the invalid departure, accepts an overnight correction and skips blank rows", async () => {
  const user = userEvent.setup();
  const onDone = vi.fn();
  render(<StayEditor {...base} stays={[]} onDone={onDone} />);
  await user.click(screen.getByText("Add stay details"));
  function change(label: string, value: string) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  change("Check-in", "2027-02-14");
  change("Check-out", "2027-02-13");
  await user.click(screen.getByText("Done"));
  expect(document.activeElement).toBe(screen.getByLabelText("Check-out"));
  change("Check-out", "2027-02-14");
  change("Arrival time", "18:00");
  change("Departure time", "09:30");
  await user.click(screen.getByText("Done"));
  expect(document.activeElement).toBe(screen.getByLabelText("Departure time"));
  expect(onDone).not.toHaveBeenCalled();
  change("Check-out", "2027-02-15");
  await user.click(screen.getByText("Add another property"));
  await user.click(screen.getByText("Done"));
  expect(onDone).toHaveBeenCalledWith({
    answer: "yes",
    stays: [expect.objectContaining({ departure_date: "2027-02-15", departure_time: "09:30" })],
  });
});

it("allows Unsure even with invalid unfinished edits and explains what will be kept", async () => {
  const user = userEvent.setup();
  const onDone = vi.fn();
  render(<StayEditor {...base} stays={[original]} onDone={onDone} />);
  await user.click(screen.getByText("Edit stay details"));
  await user.type(screen.getByLabelText("How many people?"), ".5");
  await user.click(screen.getByLabelText("Unsure"));
  expect(screen.getByText(/Done keeps your previous stay details/)).toBeTruthy();
  await user.click(screen.getByText("Done"));
  expect(onDone).toHaveBeenCalledWith({ answer: "unsure", stays: [original] });
});
