// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { stubDialog } from "../../src/components/crm/ui/stubDialog";
import { Intake, SavedEvent } from "./examples";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("keeps intake disabled through errors and reuses the entered name in review", async () => {
  const user = userEvent.setup();
  render(<Intake initial="Empty" back={() => {}} />);
  const next = screen.getByText("Next");
  expect(next).toHaveProperty("disabled", true);
  await user.type(screen.getByLabelText("Full name"), "Asha");
  const mobile = screen.getByLabelText(/Mobile number/);
  await user.type(mobile, "12");
  await user.tab();
  expect(
    screen.getByRole("textbox", {
      name: /Mobile number/,
      description: /10 digits/,
    }),
  ).toBe(mobile);
  expect(mobile.getAttribute("aria-invalid")).toBe("true");
  expect(next).toHaveProperty("disabled", true);
  await user.type(mobile, "34567890");
  expect(mobile.hasAttribute("aria-invalid")).toBe(false);
  await user.click(next);
  await user.click(screen.getByText("Save function"));
  await user.clear(screen.getByLabelText(/Notes/));
  await user.click(screen.getByText("Review"));
  expect(screen.getByText("No notes")).toBeTruthy();
  expect(screen.getByText("Asha")).toBeTruthy();
  expect(screen.getByText("Venue unknown")).toBeTruthy();
});

it("resets the same scroll container and focuses each new step heading", async () => {
  const user = userEvent.setup();
  render(<Intake initial="Intake" back={() => {}} />);
  const layout = screen.getByRole("banner").parentElement!;
  async function navigate(button: string, title: string) {
    layout.scrollTop = 130;
    await user.click(screen.getByRole("button", { name: button }));
    expect(screen.getByRole("banner").parentElement).toBe(layout);
    expect(layout.scrollTop).toBe(0);
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 1, name: title }),
    );
  }
  await navigate("Next", "Add function");
  await user.click(screen.getByLabelText("Glass House"));
  await navigate("Back", "Primary contact");
  await navigate("Next", "Add function");
  expect(screen.getByLabelText("Glass House")).toHaveProperty("checked", true);
  await navigate("Save function", "Budget and quote");
  await navigate("Review", "Review the event");
  await navigate("Edit budget and quotes", "Budget and quote");
});

function showRecord({ failOnce = false, draft = "New terms" } = {}) {
  stubDialog();
  render(<SavedEvent back={() => {}} failOnce={failOnce} />);
  const edit = screen.getByRole("button", { name: "Edit budget and quotes" });
  edit.focus();
  fireEvent.click(edit);
  const sheet = screen.getByRole("dialog", { name: "Budget and quotes" });
  fireEvent.change(within(sheet).getByLabelText("Notes"), {
    target: { value: draft },
  });
  return { edit, sheet };
}

it("discards cancelled edits and returns focus to the opener", () => {
  const { edit, sheet } = showRecord();
  fireEvent.click(within(sheet).getByText("Cancel"));
  expect(document.activeElement).toBe(edit);
  fireEvent.click(edit);
  expect(
    within(screen.getByRole("dialog")).getByLabelText("Notes"),
  ).toHaveProperty("value", "Include valet parking and kitchen");
});

it("blocks dismissal while busy, preserves failed edits and offers a single Undo", () => {
  vi.useFakeTimers();
  const { sheet } = showRecord({ failOnce: true });
  const done = within(sheet).getByText("Done");
  fireEvent.click(done);
  expect(document.activeElement).toBe(within(sheet).getByRole("heading"));
  expect(done).toHaveProperty("disabled", true);
  fireEvent(sheet, new Event("cancel", { cancelable: true }));
  expect(sheet.hasAttribute("open")).toBe(true);
  act(() => vi.advanceTimersByTime(900));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(within(sheet).getByLabelText("Notes")).toHaveProperty(
    "value",
    "New terms",
  );
  fireEvent.click(screen.getByText("Retry"));
  act(() => vi.advanceTimersByTime(900));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(
    within(screen.getByRole("tabpanel")).getByText("New terms"),
  ).toBeTruthy();
  fireEvent.click(within(screen.getByRole("status")).getByText("Undo"));
  expect(screen.queryByText("Undo")).toBeNull();
  expect(screen.getByText("Include valet parking and kitchen")).toBeTruthy();
});

it("keeps deliberately cleared notes after the five-second Undo window", () => {
  vi.useFakeTimers();
  const { sheet } = showRecord({ draft: "" });
  fireEvent.click(within(sheet).getByText("Done"));
  act(() => vi.advanceTimersByTime(900));
  expect(screen.getByText("No notes")).toBeTruthy();
  act(() => vi.advanceTimersByTime(4999));
  expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(screen.getByRole("status").textContent).toBe("");
  expect(screen.getByText("No notes")).toBeTruthy();
});
