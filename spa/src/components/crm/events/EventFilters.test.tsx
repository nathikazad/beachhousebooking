// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { filterEvents, noFilters } from "../../../utils/lib/crm/eventFilters";
import { stubDialog } from "../ui/stubDialog";
import { ActiveFilters, EventFilterSheet, FilterButton, FilterEmpty, staffOptions } from "./EventFilters";

beforeEach(stubDialog);
afterEach(cleanup);

const events = [
  { owner_staff_id: "t", stage: "quote_sent", visit: { completed: 1, scheduled: false } },
  { owner_staff_id: "y", stage: "quote_sent", visit: { completed: 2, scheduled: true } },
  { owner_staff_id: "i", stage: "lost", visit: { completed: 0, scheduled: true } },
  { owner_staff_id: "t", stage: "new_inquiry", visit: null },
].map((event, i) => ({
  ...event,
  functions: i === 0
    ? [{ event_date: "2027-02-14" }, { event_month: "2027-02" }, {}]
    : i === 1 ? [{ event_month: "2027-02" }] : [{}],
}));
const staff = staffOptions(
  ["Thejas", "Yasmeen", "Indhu", "Thejas"].map((display_name, i) => ({
    ...events[i],
    owner: { display_name },
    ownerPhotoUrl: null,
  })),
);

function List({ hits, retry }: { hits?: typeof events; retry?: () => void }) {
  const [filters, setFilters] = useState(noFilters);
  const [open, setOpen] = useState(false);
  const result = hits && filterEvents(hits, filters);
  const choices = hits && staff;
  function apply(next: typeof filters) {
    setFilters(next);
    setOpen(false);
  }
  return (
    <>
      <FilterButton filters={filters} onOpen={() => setOpen(true)} />
      <ActiveFilters filters={filters} staff={choices} onApply={apply} />
      {result && <output>{result.matches.length} shown</output>}
      {result?.matches.length === 0 && <FilterEmpty onReset={() => apply(noFilters)} />}
      {open && (
        <EventFilterSheet
          filters={filters}
          staff={choices}
          events={hits}
          retry={retry}
          onApply={apply}
          onDismiss={() => setOpen(false)}
        />
      )}
    </>
  );
}

const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => userEvent.click(button(name));
const dialog = () => screen.getByRole("dialog");

it("distinguishes All stages from the daily default and removes the whole scope in one tap", async () => {
  render(<List hits={events} />);
  screen.getByText("3 shown");
  expect(screen.queryByRole("group", { name: "Active filters" })).toBeNull();
  await click("Filters");
  await click("All stages");
  expect(button("All stages").getAttribute("aria-pressed")).toBe("true");
  for (const stage of ["New inquiry", "Quote sent", "Pre-confirmed", "Confirmed", "Lost"]) {
    expect(button(stage).getAttribute("aria-pressed")).toBe("true");
  }
  await click("Show 4 events");
  button("Filters, 5 selected");
  screen.getByText("4 shown");
  await click("Remove All stages filter");
  screen.getByText("3 shown");
  await click("Filters");
  await click("All stages");
  await click("Clear inquiry stage");
  await click("Show 3 events");
  button("Filters");
});

it("removing All stages leaves the chosen associate, visit and date intact", async () => {
  render(<List hits={events} />);
  await click("Filters");
  await click("Yasmin");
  await click("Scheduled");
  await click("Month only");
  await click("All stages");
  await click("Show 1 event");
  await click("Remove All stages filter");
  button("Filters, 3 selected");
  screen.getByRole("img", { name: "Yasmin" });
  screen.getByText("Scheduled");
  screen.getByText("Month only");
  screen.getByText("1 shown");
});

it("removes one stage at a time and keeps the other groups in force", async () => {
  render(<List hits={events} />);
  await click("Filters");
  await click("Scheduled");
  await click("Quote sent");
  await click("Lost");
  await click("Show 2 events");
  await click("Remove Quote sent filter");
  screen.getByText("1 shown");
  button("Filters, 2 selected");
  await click("Remove Lost filter");
  screen.getByText("1 shown");
  button("Filters, 1 selected");
  await click("Clear all");
  screen.getByText("3 shown");
});

it("previews any function on the search hits and keeps the date chips through dismissal", async () => {
  render(<List hits={events.slice(0, 2)} />);
  await click("Filters");
  const dates = within(screen.getByRole("group", { name: "Date status" }));
  expect(dates.getAllByRole("button").map((b) => b.textContent)).toEqual(["Exact date", "Month only", "Not decided"]);
  await click("Exact date");
  button("Show 1 event");
  await click("Month only");
  button("Show 2 events");
  await click("Scheduled");
  await click("Show 1 event");
  const active = within(screen.getByRole("group", { name: "Active filters" }));
  active.getByText("Month only");
  active.getByText("Exact date");
  await click("Filters, 3 selected");
  await click("Clear date status");
  await click("Close");
  active.getByText("Month only");
  await click("Filters, 3 selected");
  await click("Month only");
  await click("Show 0 events");
  await click("Reset filters");
  screen.getByText("2 shown");
});

it("previews the search subset before applying, renders portraits, then resets only filters", async () => {
  render(<List hits={events.slice(0, 3)} />);
  await click("Filters");
  const stageGroup = screen.getByRole("group", { name: "Inquiry stage" });
  expect(
    within(stageGroup)
      .getAllByRole("button")
      .map((item) => item.textContent),
  ).toEqual(["All stages", "New inquiry", "Quote sent", "Pre-confirmed", "Confirmed", "Lost"]);
  await click("Tejas");
  await click("Yasmin");
  await click("Visited");
  screen.getByText("2 shown");
  await click("Show 2 events");
  screen.getByText("2 shown");
  screen.getByRole("img", { name: "Tejas" });
  screen.getByRole("img", { name: "Yasmin" });
  screen.getByText("Visited");
  await click("Filters, 3 selected");
  await click("Lost");
  await click("Show 0 events");
  screen.getByText("Lost");
  await click("Reset filters");
  screen.getByText("2 shown");
  expect(screen.queryByText("Clear all")).toBeNull();
});

it("discards group or full clears on Close, Escape and backdrop dismissal", async () => {
  render(<List hits={events} />);
  await click("Filters");
  await click("Quote sent");
  await click("Show 2 events");
  const trigger = button("Filters, 1 selected");
  for (const reason of ["close", "escape", "backdrop"]) {
    await userEvent.click(trigger);
    expect(button("Quote sent").getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(within(dialog()).getByText("Clear all"));
    button("Show 3 events");
    if (reason === "close") await click("Close");
    if (reason === "escape") fireEvent(dialog(), new Event("cancel", { cancelable: true }));
    if (reason === "backdrop") await userEvent.click(dialog());
    expect(document.activeElement).toBe(trigger);
    screen.getByText("2 shown");
  }
  await click("Clear all");
  screen.getByText("3 shown");
});

it("clears each group independently and refreshes a draft without inventing a zero count", async () => {
  const { rerender } = render(<List hits={events} />);
  await click("Filters");
  await click("Scheduled");
  await click("Lost");
  await click("Yasmin");
  button("Show 0 events");
  button("Clear inquiry stage").focus();
  await userEvent.keyboard("{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Inquiry stage" }));
  button("Show 1 event");
  await click("Clear sales associate");
  const notice = screen.getByText(/Visit details unavailable for 1 event/);
  expect(notice.closest("footer")?.contains(button("Show 1 event"))).toBe(true);
  rerender(<List />);
  expect(button("Loading events…")).toHaveProperty("disabled", true);
  rerender(<List hits={events.slice(0, 2)} />);
  button("Show 1 event");
  await click("Clear site visit");
  await click("Show 2 events");
  button("Filters");
});

it("retries a failed refresh in the sheet without losing the draft or declaring an owner missing", async () => {
  const retry = vi.fn();
  const { rerender } = render(<List hits={events} />);
  await click("Filters");
  await click("Tejas");
  await click("Show 2 events");
  await click("Filters, 1 selected");
  await click("Quote sent");
  rerender(<List retry={retry} />);
  within(dialog()).getByRole("alert");
  screen.getByText("Couldn’t load associates.");
  screen.getByRole("img", { name: "Selected associate" });
  expect(screen.queryByLabelText("Unavailable associate")).toBeNull();
  expect(screen.queryByText("Unavailable associate")).toBeNull();
  await userEvent.click(within(dialog()).getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledOnce();
  rerender(<List />);
  expect(document.activeElement).toBe(button("Loading events…").closest("footer"));
  screen.getByText("Loading associates…");
  screen.getByRole("img", { name: "Selected associate" });
  expect(screen.queryByText("Unavailable associate")).toBeNull();
  expect(button("Loading events…")).toHaveProperty("disabled", true);
  rerender(<List hits={events} />);
  expect(button("Tejas").getAttribute("aria-pressed")).toBe("true");
  expect(button("Quote sent").getAttribute("aria-pressed")).toBe("true");
  await click("Show 1 event");
  button("Filters, 2 selected");
  screen.getByText("1 shown");
});

it("keeps distinct IDs with the same display name", () => {
  const same = { owner: { display_name: "Tejas" }, ownerPhotoUrl: null };
  const options = staffOptions(["1", "2", "1"].map((owner_staff_id) => ({ ...same, owner_staff_id })));
  expect(options.map(({ label }) => label)).toEqual(["Tejas · 1", "Tejas · 2"]);
});

it("returns focus to the group after removing its only missing owner from an empty result", async () => {
  const filters = { ...noFilters, staff: ["former"] };
  const controls = { filters, staff: [], onApply: vi.fn() };
  render(
    <>
      <ActiveFilters {...controls} />
      <EventFilterSheet {...controls} onDismiss={() => {}} events={[]} />
    </>,
  );
  screen.getByRole("img", { name: "Unavailable associate" });
  button("Unavailable associate").focus();
  await userEvent.keyboard("{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Sales associate" }));
  screen.getByText("No associates");
  await click("Show 0 events");
  expect(controls.onApply).toHaveBeenCalledWith(noFilters);
});

it("removes one missing associate at a time alongside current selections", async () => {
  const filters = { ...noFilters, staff: ["former-1", "y", "former-2"] };
  const onApply = vi.fn();
  const controls = { filters, staff, onApply };
  render(<EventFilterSheet {...controls} events={events} onDismiss={() => {}} />);
  const missing = screen.getAllByRole("button", { name: "Unavailable associate", pressed: true });
  expect(missing).toHaveLength(2);
  missing[0].focus();
  await userEvent.keyboard("{Enter}");
  expect(document.activeElement).toBe(missing[1]);
  expect(button("Unavailable associate")).toBe(missing[1]);
  expect(button("Yasmin").getAttribute("aria-pressed")).toBe("true");
  await click("Show 1 event");
  expect(onApply).toHaveBeenCalledWith({ ...noFilters, staff: ["y", "former-2"] });
});
