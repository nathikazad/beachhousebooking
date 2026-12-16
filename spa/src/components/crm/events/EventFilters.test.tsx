// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, beforeEach, expect, it } from "vitest";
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
];
const staff = staffOptions(
  ["Thejas", "Yasmeen", "Indhu", "Thejas"].map((display_name, i) => ({
    ...events[i],
    owner: { display_name },
    ownerPhotoUrl: null,
  })),
  ({ name }) => <span>{name[0]}</span>,
);

function List({ hits }: { hits?: typeof events }) {
  const [filters, setFilters] = useState(noFilters);
  const [open, setOpen] = useState(false);
  const result = hits && filterEvents(hits, filters);
  function apply(next: typeof filters) {
    setFilters(next);
    setOpen(false);
  }
  return (
    <>
      <FilterButton filters={filters} onOpen={() => setOpen(true)} />
      <ActiveFilters filters={filters} staff={staff} onApply={apply} />
      {result && <output>{result.matches.length} shown</output>}
      {result?.matches.length === 0 && <FilterEmpty onReset={() => apply(noFilters)} />}
      {open && (
        <EventFilterSheet
          filters={filters}
          staff={staff}
          events={hits}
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

it("previews the search subset before applying, renders portraits, then resets only filters", async () => {
  render(<List hits={events.slice(0, 3)} />);
  await click("Filters");
  await click("Tejas");
  await click("Yasmin");
  await click("Visited");
  screen.getByText("3 shown");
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
  screen.getByText("3 shown");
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
    button("Show 4 events");
    if (reason === "close") await click("Close");
    if (reason === "escape") fireEvent(dialog(), new Event("cancel", { cancelable: true }));
    if (reason === "backdrop") await userEvent.click(dialog());
    expect(document.activeElement).toBe(trigger);
    screen.getByText("2 shown");
  }
  await click("Clear all");
  screen.getByText("4 shown");
});

it("clears each group independently and refreshes a draft without inventing a zero count", async () => {
  const { rerender } = render(<List hits={events} />);
  await click("Filters");
  await click("Scheduled");
  await click("Lost");
  await click("Yasmin");
  button("Show 0 events");
  await click("Clear inquiry stage");
  button("Show 1 event");
  await click("Clear sales associate");
  button("Show 2 events");
  screen.getByText(/Visit details unavailable for 1 event/);
  rerender(<List />);
  expect((button("Results unavailable") as HTMLButtonElement).disabled).toBe(true);
  rerender(<List hits={events.slice(0, 2)} />);
  button("Show 1 event");
  await click("Clear site visit");
  await click("Show 2 events");
  button("Filters");
});

it("keeps distinct IDs with the same display name", () => {
  const same = { owner: { display_name: "Tejas" }, ownerPhotoUrl: null };
  const options = staffOptions(
    ["1", "2", "1"].map((owner_staff_id) => ({ ...same, owner_staff_id })),
    () => null,
  );
  expect(options.map(({ value }) => value)).toEqual(["1", "2"]);
});

it("keeps a missing owner visible and clearable when the timeline refreshes", async () => {
  const filters = { ...noFilters, staff: ["former"] };
  const applied: (typeof noFilters)[] = [];
  const controls = { filters, staff, onApply: (next: typeof noFilters) => applied.push(next) };
  render(
    <>
      <ActiveFilters {...controls} />
      <EventFilterSheet {...controls} onDismiss={() => {}} events={events} />
    </>,
  );
  screen.getByRole("img", { name: "Unavailable associate" });
  button("Show 0 events");
  await click("Clear sales associate");
  await click("Scheduled");
  await click("Scheduled");
  await click("Show 4 events");
  expect(applied).toEqual([noFilters]);
});
