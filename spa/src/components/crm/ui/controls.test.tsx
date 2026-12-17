// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  BottomNav,
  BottomSheet,
  Button,
  CheckboxTile,
  MobileLayout,
  SegmentedControl,
  Tabs,
  TextAction,
  TextField,
  Toast,
} from "./index";
import { stubDialog } from "./stubDialog";

afterEach(cleanup);

it("keeps secondary actions out of submission and blocks busy and disabled activation", async () => {
  const user = userEvent.setup();
  const submit = vi.fn((e) => e.preventDefault());
  const activate = vi.fn();
  render(
    <form onSubmit={submit}>
      <TextAction onClick={activate}>Edit</TextAction>
      <TextAction danger disabled onClick={activate}>
        Remove
      </TextAction>
      <Button type="submit" pending onClick={activate}>
        Save
      </Button>
      <Button tone="secondary" disabled onClick={activate}>
        Next
      </Button>
      <Button tone="danger" pending onClick={activate}>
        Delete
      </Button>
    </form>,
  );
  const save = screen.getByRole("button", { name: "Save" });
  expect(save.getAttribute("aria-busy")).toBe("true");
  await user.click(save);
  await user.click(screen.getByText("Next"));
  await user.click(screen.getByText("Remove"));
  await user.click(screen.getByText("Delete"));
  await user.click(screen.getByText("Edit"));
  expect(activate).toHaveBeenCalledTimes(1);
  expect(submit).not.toHaveBeenCalled();
});

it("combines external descriptions with field messages and prioritizes errors", () => {
  const field = (error?: string) => (
    <>
      <p id="currency">In rupees</p>
      <p id="tax">Before tax</p>
      <TextField
        label="Quote"
        aria-describedby="currency tax"
        aria-invalid={false}
        hint="If known"
        error={error}
      />
    </>
  );
  const { rerender } = render(field());
  const quote = screen.getByRole("textbox", {
    name: "Quote",
    description: "In rupees Before tax If known",
  });
  expect(quote.getAttribute("aria-invalid")).toBe("false");
  rerender(field("Check the amount"));
  expect(
    screen.getByRole("textbox", {
      name: "Quote",
      description: "In rupees Before tax Check the amount",
    }),
  ).toBe(quote);
  expect(quote.getAttribute("aria-invalid")).toBe("true");
  rerender(field());
  expect(quote.getAttribute("aria-invalid")).toBe("false");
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
    const inactive = screen.getByRole("button", {
      name: active === "today" ? "Events" : "Today",
    });
    expect(inactive.hasAttribute("aria-current")).toBe(false);
    expect(inactive.querySelector("svg")?.getAttribute("fill")).toBe("none");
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
  const details = screen.getByRole("tabpanel", { name: "Details" });
  details.scrollTop = 180;
  await user.click(screen.getByRole("tab", { name: "Details" }));
  await user.keyboard("{End}");
  expect(document.activeElement).toBe(
    screen.getByRole("tab", { selected: true, name: "History" }),
  );
  const history = screen.getByRole("tabpanel", { name: "History" });
  expect(history.textContent).toBe("Timeline");
  history.scrollTop = 75;
  expect(screen.queryByRole("textbox")).toBeNull();
  await user.keyboard("{ArrowRight}");
  expect(screen.getByRole("tabpanel")).toBe(details);
  expect(details.scrollTop).toBe(180);
  expect(screen.getByLabelText("Draft")).toHaveProperty("value", "Wedding");
  await user.keyboard("{ArrowLeft}");
  expect(screen.getByRole("tabpanel")).toBe(history);
  expect(history.scrollTop).toBe(75);
});

it("reveals a sheet opener clipped above its event panel without moving the page", async () => {
  stubDialog();
  const user = userEvent.setup();
  function EventPage() {
    const [open, setOpen] = useState(false);
    return (
      <MobileLayout header="Event">
        <Tabs
          label="Event"
          value="details"
          onChange={vi.fn()}
          items={[{
            key: "details",
            label: "Details",
            panel: <Button onClick={() => setOpen(true)}>Add follow-up</Button>,
          }]}
        />
        <BottomSheet title="Follow-up" open={open} onDismiss={() => setOpen(false)}>
          <p>Choose a person</p>
        </BottomSheet>
      </MobileLayout>
    );
  }
  const page = render(<EventPage />).container.firstElementChild!;
  const panel = screen.getByRole("tabpanel");
  const opener = screen.getByText("Add follow-up");
  panel.scrollTop = 120;
  panel.getBoundingClientRect = () => new DOMRect(0, 100, 390, 250);
  let position = 270;
  opener.getBoundingClientRect = () => new DOMRect(20, position - panel.scrollTop, 350, 46);
  await user.click(opener);
  position = 180; // Content above the button reflows while the sheet is open.
  await user.click(screen.getByLabelText("Close"));
  expect(document.activeElement).toBe(opener);
  expect(opener.getBoundingClientRect().top).toBeGreaterThan(panel.getBoundingClientRect().top);
  expect(opener.getBoundingClientRect().bottom).toBeLessThan(panel.getBoundingClientRect().bottom);
  expect(page.scrollTop).toBe(0);
});

it("blocks sheet dismissal while busy and returns focus after dismissal", async () => {
  const user = userEvent.setup();
  stubDialog();
  function Sheet({ pending }: { pending: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open</Button>
        <BottomSheet
          open={open}
          title="Options"
          pending={pending}
          onDismiss={() => setOpen(false)}
        >
          <p>Choose a filter</p>
        </BottomSheet>
      </>
    );
  }
  const { rerender } = render(<Sheet pending={false} />);
  const opener = screen.getByText("Open");
  await user.click(opener);
  const sheet = screen.getByRole("dialog", { name: "Options" });
  await user.click(within(sheet).getByText("Choose a filter"));
  rerender(<Sheet pending />);
  expect(document.activeElement).toBe(within(sheet).getByRole("heading"));
  expect(within(sheet).getByLabelText("Close")).toHaveProperty("disabled", true);
  fireEvent(sheet, new Event("cancel", { cancelable: true }));
  fireEvent.click(sheet);
  expect(sheet).toHaveProperty("open", true);
  rerender(<Sheet pending={false} />);
  fireEvent(sheet, new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
  await user.click(opener);
  fireEvent.click(screen.getByRole("dialog"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
});

it("keeps the toast status mounted and only offers an action with a message", async () => {
  const user = userEvent.setup();
  const action = { label: "Undo", onClick: vi.fn() };
  const { rerender } = render(<Toast message={null} action={action} />);
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("");
  rerender(<Toast message="Saved" action={action} />);
  expect(screen.getByRole("status")).toBe(status);
  expect(within(status).getByText("Saved")).toBeTruthy();
  await user.click(within(status).getByRole("button", { name: "Undo" }));
  expect(action.onClick).toHaveBeenCalledOnce();
  rerender(<Toast message={null} action={action} />);
  expect(screen.getByRole("status")).toBe(status);
  expect(status.textContent).toBe("");
});
