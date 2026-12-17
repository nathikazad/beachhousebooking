// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  functionChoices,
  serviceLine,
  type FunctionChoices as Choices,
} from "../../../utils/lib/crm/functionChoices";
import { FunctionChoices, ServicesSummary } from "./FunctionChoices";

afterEach(cleanup);

const blank = functionChoices();
const haldi: Choices = { ...blank, dj: "no", kitchen: "yes", valet: "no", service_notes: "Outdoor lunch" };
const sangeet: Choices = { ...haldi, dj: "yes", valet: "yes", service_notes: "Sound check" };
const wedding: Choices = { ...haldi, valet: "yes", service_notes: null };

function answer(service: string, name: string) {
  return within(screen.getByRole("group", { name: service })).getByRole("radio", {
    name,
  }) as HTMLInputElement;
}

it("keeps notes and sibling selections intact through checkbox, touch and keyboard changes", async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  function Editor() {
    const [value, setValue] = useState(blank);
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(value);
        }}
      >
        <FunctionChoices value={value} onChange={setValue} />
        <button>Save</button>
      </form>
    );
  }
  render(<Editor />);
  expect(screen.getAllByRole("checkbox").map((input) => input.parentElement?.textContent)).toEqual([
    "Blue House",
    "Glass House",
    "Meadow Lane",
    "Villa Armati",
    "Annex",
    "Le Chalet",
    "Daffodil",
  ]);
  await user.click(screen.getByLabelText("Daffodil"));
  expect(screen.getAllByRole("radio", { checked: false })).toHaveLength(15);
  await user.click(screen.getByLabelText("Annex"));
  await user.click(screen.getByLabelText("Blue House"));
  await user.type(screen.getByLabelText(/Service notes/), "Stage left");
  await user.click(answer("DJ", "Yes"));
  await user.click(answer("Kitchen", "No"));
  answer("Kitchen", "Unsure").focus();
  await user.keyboard(" ");
  expect(answer("Kitchen", "Unsure").checked).toBe(true);
  await user.click(answer("Overnight stay", "No"));
  await user.click(answer("Beach setup", "Unsure"));
  await user.click(screen.getByRole("button", { name: "Clear Beach setup answer" }));
  expect(answer("Beach setup", "Unsure").checked).toBe(false);
  await user.click(screen.getByLabelText("Villa Armati"));
  await user.click(screen.getByLabelText("Villa Armati"));
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByText("Save"));
  expect(save).toHaveBeenCalledWith({
    ...blank,
    venues: ["Blue House", "Annex", "Daffodil"],
    service_notes: "Stage left",
    dj: "yes",
    kitchen: "unsure",
    stay_requested: "no",
  });
  expect(blank).toEqual(functionChoices());
});

it("reopens every answer including explicit Unsure separately from untouched and No", () => {
  render(
    <FunctionChoices
      value={{ ...sangeet, venues: ["Annex"], beach_setup: "unsure", stay_requested: "no" }}
      onChange={vi.fn()}
    />,
  );
  expect(screen.getByRole("checkbox", { name: "Annex", checked: true })).toBeTruthy();
  expect(answer("Beach setup", "Unsure").checked).toBe(true);
  expect(answer("Overnight stay", "No").checked).toBe(true);
  expect(screen.getByDisplayValue("Sound check")).toBeTruthy();
});

it("shows the requested services on each card and across all three functions", () => {
  expect(serviceLine(haldi)).toBe("Kitchen");
  expect(serviceLine(sangeet)).toBe("DJ, kitchen and valet");
  expect(serviceLine(wedding)).toBe("Kitchen and valet");
  render(
    <ServicesSummary
      items={[
        { name: "Haldi", choices: haldi },
        { name: "Sangeet", choices: sangeet },
        { name: "Wedding", choices: wedding },
      ]}
    />,
  );
  expect(screen.getByText("Sangeet only")).toBeTruthy();
  expect(screen.getByText("All three functions")).toBeTruthy();
  expect(screen.getByText("Valet")).toBeTruthy();
  expect(screen.getByText("Sangeet and Wedding")).toBeTruthy();
  expect(screen.getAllByText("Not asked")).toHaveLength(2);
});

it("numbers duplicate names in card order even when the later function was added first", () => {
  render(
    <ServicesSummary
      items={[
        { name: "Wedding", event_date: "2027-02-14", start_time: "18:00", choices: sangeet },
        { name: "Wedding", event_date: "2027-02-14", start_time: "09:00", choices: haldi },
        { name: "Haldi", event_date: "2027-02-13", choices: haldi },
      ]}
    />,
  );
  expect(screen.getAllByText("Wedding (#3) only")).toHaveLength(2);
});

it("avoids claiming exclusivity when answers are missing and distinguishes repeated names", () => {
  const { rerender } = render(<ServicesSummary items={[]} />);
  expect(screen.queryByText("Services")).toBeNull();
  rerender(
    <ServicesSummary
      items={[
        { name: "Wedding", choices: sangeet },
        { name: "Wedding" },
        { name: "Reception", choices: { ...blank, dj: "unsure" } },
      ]}
    />,
  );
  expect(
    screen.getByText("Yes for Wedding (#1) · Unsure for Reception · Not asked for Wedding (#2)"),
  ).toBeTruthy();
  rerender(<ServicesSummary items={[{ name: "Wedding", choices: haldi }]} />);
  expect(screen.getAllByText("No")).toHaveLength(2);
  expect(screen.getByText("Yes")).toBeTruthy();
});
