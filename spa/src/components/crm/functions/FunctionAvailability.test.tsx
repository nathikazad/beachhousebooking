// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Availability, VenueAvailability } from "../../../utils/lib/crm/bookingLinks";
import { functionChoices } from "../../../utils/lib/crm/functionChoices";
import { functionDraft, type FunctionDraft } from "../../../utils/lib/crm/functions";
import { stubDialog } from "../ui/stubDialog";
import { FunctionList } from "./FunctionList";

const item: FunctionDraft = {
  ...functionDraft(),
  key: "w",
  name: "Wedding",
  guest_count: "250",
  event_date: "2027-02-12",
  start_time: "10:00",
  end_time: "16:00",
  choices: { ...functionChoices(), venues: ["Blue House"] },
};
const hold = { holder: "Demo Priya", start: "2027-02-12T04:30:00.000Z", end: "2027-02-12T10:30:00.000Z" };
const check = (result: VenueAvailability) => ({ w: { "Blue House": result } });
function list(data: Availability | null | undefined, value = [item], refresh?: () => void) {
  return <FunctionList value={value} availability={{ data, refresh }} />;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("keeps a clear date compact and names an unchecked venue without offering a hold", async () => {
  const venues: FunctionDraft["choices"]["venues"] = ["Blue House", "Glass House"];
  const value = [{ ...item, choices: { ...item.choices, venues } }];
  const onAction = vi.fn();
  const card = (data: Availability) => (
    <FunctionList value={value} availability={{ data, actions: { w: "hold" }, onAction }} />
  );
  const { rerender } = render(card({ w: {
    "Blue House": { kind: "available" },
    "Glass House": { kind: "available" },
  } }));
  screen.getByText("Blue House, Glass House");
  expect(screen.queryByRole("group", { name: /availability/ })).toBeNull();
  expect(screen.getByRole("status").classList.contains("sr-only")).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: "Hold date" }));
  expect(onAction).toHaveBeenCalledWith("w", "hold", expect.any(HTMLElement));

  rerender(card(check({ kind: "available" })));
  const missing = screen.getByRole("group", { name: "Glass House availability" });
  expect(missing.textContent).toContain("Glass House · Couldn’t check availability.");
  expect(screen.queryByRole("button", { name: "Hold date" })).toBeNull();
});

it("shows the right result after chronological sorting, including a real zero guest count", () => {
  const data: Availability = {
    ...check({ kind: "available" }),
    other: { "Blue House": { kind: "held_here", ...hold } },
  };
  render(list(data, [item, { ...item, key: "other", event_date: "2027-02-11", guest_count: "0" }]));
  const [first, second] = screen.getAllByRole("listitem");
  within(first).getByText("Held for this event by Demo Priya");
  within(first).getByText("0 guests");
  screen.getByText("2 functions · February 2027");
  within(second).getByText("2");
  within(second).getByRole("heading", { name: item.name });
  within(second).getByText("Fri, 12 Feb 2027");
  within(second).getByText("10:00 am – 4:00 pm IST");
  within(second).getByText("250 guests");
  within(second).getByText("Available");
  expect(screen.queryByRole("button", { name: /Hold date|Release hold|View details/i })).toBeNull();
});

it("prompts only for the missing fields, and never invents an end date", () => {
  const { rerender } = render(list(null, [{ ...item, end_time: "", guest_count: "" }]));
  screen.getByText("Add an end time to check availability.");
  screen.getByText("Guests pending");
  rerender(list(null, [{ ...item, choices: functionChoices(), event_date: "" }]));
  expect(screen.queryByText(/check availability/i)).toBeNull();
  expect(screen.queryByLabelText("Refresh availability")).toBeNull();
  rerender(list(check({ kind: "available" }), [{ ...item, end_time: "10:00" }]));
  screen.getByText(/Start and end are the same/);
  rerender(list(check({ kind: "available" }), [{ ...item, end_time: "00:00" }]));
  screen.getByText(/This may run overnight/);
  expect(screen.queryByText("Available")).toBeNull();
});

it("hides stale availability and hold controls on partial dates and closed events", () => {
  for (const itemState of [{ event_date: "" }, { event_date: "", event_month: "2027-02" }, {}]) {
    const { unmount } = render(
      <FunctionList
        value={[{ ...item, ...itemState }]}
        availability={{
          closed: !("event_date" in itemState),
          data: check({ kind: "available" }),
          actions: { w: "hold" },
          onAction: vi.fn(),
        }}
      />,
    );
    expect(screen.queryByText("Available")).toBeNull();
    expect(screen.queryByRole("button", { name: /Hold date|availability/i })).toBeNull();
    unmount();
  }
});

it("labels a different guest count from Booking and drops it with a stale read", () => {
  const data = check({ kind: "held_here", ...hold });
  const { rerender } = render(
    <FunctionList value={[item]} availability={{ data, bookingGuests: { w: 0 } }} />,
  );
  screen.getByText("250 guests");
  screen.getByText("Booking lists 0 guests.");
  rerender(list(null));
  screen.getByText("250 guests");
  expect(screen.queryByText(/Booking lists/)).toBeNull();
});

it("keeps venue checks separate and the other event sheet read only with the actual India-local hold times", async () => {
  stubDialog();
  const user = userEvent.setup();
  const refresh = vi.fn();
  render(
    list(
      {
        w: {
          "Blue House": {
            kind: "held_elsewhere",
            holder: "Demo Priya",
            start: "2027-02-11T16:30:00Z",
            end: "2027-02-12T12:00:00Z",
          },
          "Glass House": { kind: "available" },
          Annex: { kind: "unsupported" },
        },
      },
      [{ ...item, choices: { ...item.choices, venues: ["Blue House", "Glass House", "Annex"] } }],
      refresh,
    ),
  );
  const blue = within(screen.getByRole("group", { name: "Blue House availability" }));
  blue.getByText("Held for another event by Demo Priya");
  expect(screen.queryByRole("group", { name: "Glass House availability" })).toBeNull();
  expect(screen.queryByText("All venues available")).toBeNull();
  within(screen.getByRole("group", { name: "Annex availability" })).getByText(/no matching venue/);
  const trigger = blue.getByRole("button", { name: "View details" });
  await user.click(trigger);
  const sheet = within(screen.getByRole("dialog", { name: "Held by Demo Priya" }));
  sheet.getByText("Blue House");
  sheet.getByText("Thu, 11 Feb 2027 – Fri, 12 Feb 2027");
  sheet.getByText("10:00 pm – 5:30 pm IST");
  sheet.getByText("Preconfirmed");
  expect(sheet.queryByRole("link")).toBeNull();
  expect(sheet.getAllByRole("button")).toHaveLength(2);
  await user.click(sheet.getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(refresh).toHaveBeenCalledOnce();
});

it("opens the held reservation in Booking from hold details, only for an ID Booking can open", async () => {
  stubDialog();
  const { rerender } = render(list(check({ kind: "held_elsewhere", ...hold, bookingId: "71" })));
  await userEvent.click(screen.getByRole("button", { name: "View details" }));
  const link = within(screen.getByRole("dialog")).getByRole("link", { name: /View booking/ });
  expect(link.getAttribute("href")).toBe(location.origin + "/protected/booking/71");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  for (const bookingId of [undefined, "9007199254740993", "x"]) {
    rerender(list(check({ kind: "held", ...hold, bookingId })));
    expect(within(screen.getByRole("dialog")).queryByRole("link")).toBeNull();
  }
});

it("returns focus to the same function when checking again replaces the trigger", async () => {
  stubDialog();
  const view = render(
    list(check({ kind: "held_elsewhere", ...hold }), [item], () => view.rerender(list(undefined))),
  );
  await userEvent.click(screen.getByRole("button", { name: "View details" }));
  await userEvent.click(screen.getByRole("button", { name: "Done" }));
  screen.getByRole("status", { name: "Loading" });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Wedding" })));
});

it("keeps unlinked holds distinct from a verified association and removes stale details during a refresh", async () => {
  stubDialog();
  const { rerender } = render(list(check({ kind: "held", ...hold, holder: null })));
  screen.getByText("Held in Booking · Rep unknown");
  await userEvent.click(screen.getByRole("button", { name: "View details" }));
  within(screen.getByRole("dialog")).getByText(/isn’t linked to this function/);
  rerender(list(undefined));
  expect(screen.queryByRole("dialog")).toBeNull();
  screen.getByRole("status", { name: "Loading" });
  rerender(list(check({ kind: "booked", bookingId: "25" })));
  const link = screen.getByRole("link", { name: /View booking/ });
  expect(link.getAttribute("href")).toBe(location.origin + "/protected/booking/25");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  expect(screen.queryByText(/Release hold|View details/)).toBeNull();
});

it("keeps Booked visible but never opens a different numeric reservation through rounding", () => {
  const { rerender } = render(list(check({ kind: "booked", bookingId: "9007199254740993" })));
  screen.getByText(/Booked · Check the reservation/);
  expect(screen.queryByRole("link")).toBeNull();
  rerender(list(check({ kind: "booked", bookingId: "9007199254740991" })));
  expect(screen.getByRole("link").getAttribute("href")).toBe(location.origin + "/protected/booking/9007199254740991");
});

it("removes a positive result on every uncertain read, offers retry and leaves draft cards alone", async () => {
  const refresh = vi.fn();
  const { rerender } = render(list(check({ kind: "available" })));
  screen.getByText("Available");
  const uncertain: (Availability | null | undefined)[] = [
    undefined,
    null,
    {},
    { w: {} },
    check({ kind: "review" }),
    check({ kind: "booked", bookingId: "22?client=secret" }),
    check({ kind: "held_elsewhere", ...hold, start: "invalid" }),
  ];
  for (const result of uncertain) {
    rerender(list(result, [item], refresh));
    expect(screen.queryByText("Available")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("View details")).toBeNull();
  }
  await userEvent.click(screen.getByRole("button", { name: "Refresh availability" }));
  expect(refresh).toHaveBeenCalledOnce();
  rerender(<FunctionList value={[item]} />);
  expect(screen.queryByText(/availability/i)).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  screen.getByText("Fri 12 Feb 2027 · 10 am – 4 pm IST");
});
