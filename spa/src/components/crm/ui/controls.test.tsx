// @vitest-environment jsdom
import React, { useState } from "react";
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
import {
  BottomNav,
  Button,
  CheckboxTile,
  SegmentedControl,
  Tabs,
  TextAction,
  TextField,
} from "./index";
import { Intake, SavedEvent } from "../../../../dev/crm-ui/examples";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});

it("keeps secondary actions out of submission and blocks busy and disabled activation", async () => {
  const user = userEvent.setup();
  const submit = vi.fn((e) => e.preventDefault());
  const activate = vi.fn();
  render(
    <form onSubmit={submit}>
      <TextAction onClick={activate}>Edit</TextAction>
      <Button type="submit" pending onClick={activate}>
        Save
      </Button>
      <Button disabled onClick={activate}>
        Next
      </Button>
    </form>,
  );
  const save = screen.getByRole("button", { name: "Save" });
  expect(save.getAttribute("aria-busy")).toBe("true");
  await user.click(save);
  await user.click(screen.getByText("Next"));
  await user.click(screen.getByText("Edit"));
  expect(activate).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});

it("keeps unknown values empty and exposes the error on the labelled field", () => {
  const { rerender } = render(
    <TextField label="Budget" value="" readOnly hint="If known" />,
  );
  expect(
    screen.getByRole("textbox", { name: "Budget", description: "If known" }),
  ).toHaveProperty("value", "");
  rerender(
    <TextField label="Budget" value="0" readOnly error="Confirm this amount" />,
  );
  const input = screen.getByRole("textbox", {
    name: "Budget",
    description: "Confirm this amount",
  });
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(input).toHaveProperty("value", "0");
});

it("distinguishes no answer, one choice and independent checkboxes", async () => {
  const user = userEvent.setup();
  function Group() {
    const [value, set] = useState<string | null>(null);
    return (
      <>
        <SegmentedControl
          label="Kitchen"
          options={["Yes", "No", "Unsure"].map((label) => ({
            label,
            value: label,
          }))}
          value={value}
          onChange={set}
        />
        <CheckboxTile label="Annex" />
        <CheckboxTile label="Villa" disabled />
      </>
    );
  }
  render(<Group />);
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  await user.click(screen.getByLabelText("Yes"));
  await user.click(screen.getByLabelText("No"));
  expect(screen.getByLabelText("No")).toHaveProperty("checked", true);
  await user.click(screen.getByLabelText("Annex"));
  await user.click(screen.getByLabelText("Villa"));
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(1);
});

it("exposes a solid active destination and keeps Add a separate command", async () => {
  const user = userEvent.setup();
  const onAdd = vi.fn(),
    onNavigate = vi.fn();
  const renderNav = (active: "today" | "events") => (
    <BottomNav active={active} onAdd={onAdd} onNavigate={onNavigate} />
  );
  const { rerender } = render(renderNav("today"));
  for (const active of ["today", "events"] as const) {
    rerender(renderNav(active));
    const current = screen.getByRole("button", { current: "page" });
    expect(current.textContent?.toLowerCase()).toBe(active);
    expect(current.querySelector("svg")?.getAttribute("fill")).toBe(
      "currentColor",
    );
  }
  await user.click(screen.getByLabelText("Add event"));
  expect(onAdd).toHaveBeenCalledOnce();
  expect(onNavigate).not.toHaveBeenCalled();
  await user.click(screen.getByText("Today"));
  expect(onNavigate).toHaveBeenCalledWith("today");
});

it("moves keyboard focus with tab selection and keeps each panel mounted", async () => {
  const user = userEvent.setup();
  function Panels() {
    const [value, set] = useState("a");
    return (
      <Tabs
        label="Event"
        value={value}
        onChange={set}
        items={[
          { key: "a", label: "Details", panel: <TextField label="Draft" /> },
          { key: "b", label: "History", panel: "Timeline" },
        ]}
      />
    );
  }
  render(<Panels />);
  await user.type(screen.getByLabelText("Draft"), "Wedding");
  await user.click(screen.getByRole("tab", { name: "Details" }));
  await user.keyboard("{End}");
  expect(document.activeElement).toBe(
    screen.getByRole("tab", { selected: true, name: "History" }),
  );
  expect(screen.getByRole("tabpanel", { name: "History" }).textContent).toBe(
    "Timeline",
  );
  expect(screen.queryByRole("textbox")).toBeNull();
  await user.keyboard("{ArrowRight}");
  expect(screen.getByLabelText("Draft")).toHaveProperty("value", "Wedding");
});

it("keeps intake disabled through errors and reuses the entered name in review", async () => {
  const user = userEvent.setup();
  render(<Intake initial="Empty" back={() => {}} />);
  const next = screen.getByText("Next");
  expect(next).toHaveProperty("disabled", true);
  await user.type(screen.getByLabelText("Full name"), "Asha");
  await user.type(screen.getByLabelText(/Mobile number/), "12");
  await user.tab();
  expect(
    screen.getByRole("textbox", {
      name: /Mobile number/,
      description: /10 digits/,
    }),
  ).toBeTruthy();
  expect(next).toHaveProperty("disabled", true);
  await user.type(screen.getByLabelText(/Mobile number/), "34567890");
  await user.click(next);
  await user.click(screen.getByText("Save function"));
  await user.click(screen.getByText("Review"));
  expect(screen.getByText("Asha")).toBeTruthy();
  expect(screen.getByText("Venue unknown")).toBeTruthy();
});

// jsdom lacks modal focus management. Verify native trapping and Escape in browser.
function showRecord() {
  const dialog = HTMLDialogElement.prototype;
  Object.defineProperty(dialog, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(dialog, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
  render(<SavedEvent back={() => {}} failOnce />);
  const edit = screen.getByRole("button", { name: "Edit budget and quotes" });
  edit.focus();
  fireEvent.click(edit);
  const sheet = screen.getByRole("dialog", { name: "Budget and quotes" });
  fireEvent.change(within(sheet).getByLabelText("Notes"), {
    target: { value: "New terms" },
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
  const { sheet } = showRecord();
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
