// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { EventDetailsScreen } from "./EventDetailsScreen";

afterEach(cleanup);
it("avoids a mixed range but names a single month or undecided function", () => {
  const wedding = { name: "Wedding", position: 1, event_date: "2027-02-14" };
  const reception = { name: "Reception", position: 2, event_date: null, event_month: "2027-02" };
  const haldi = { name: "Haldi", position: 3, event_date: null, event_month: null };
  const view = (functions: (typeof wedding | typeof reception | typeof haldi)[]) => (
    <EventDetailsScreen
      event={{ stage: "new_inquiry", contacts: [{ person: { full_name: "Meera Iyer" } }], functions } as EventRecord}
      owner="Lee"
      indicators={{ quoteCount: 0, visit: null, ownerPhotoUrl: null }}
      onBack={vi.fn()}
    >
      Inquiry
    </EventDetailsScreen>
  );
  const { rerender } = render(view([wedding, reception, haldi]));
  screen.getByRole("heading", { name: "Wedding · 3 functions" });
  rerender(view([reception]));
  screen.getByRole("heading", { name: "Reception · February 2027" });
  rerender(view([haldi]));
  screen.getByRole("heading", { name: "Haldi · Date not decided" });
});

it("uses calendar days, avoids a singular quote shortcut and keeps the same details while reading updates", () => {
  const event = {
    stage: "new_inquiry",
    contacts: [{ person: { full_name: "Shah" } }],
    functions: [
      { name: "Wedding", position: 1, event_date: "2027-02-14" },
      { name: "Haldi", position: 2, event_date: "2027-02-12" },
    ],
  } as EventRecord;
  const props = {
    event,
    owner: "Lee",
    indicators: { quoteCount: 3, visit: null, ownerPhotoUrl: null },
    onBack: vi.fn(),
  };
  const { rerender } = render(<EventDetailsScreen {...props}>Inquiry</EventDetailsScreen>);
  expect(screen.queryByRole("tab")).toBeNull();
  expect(screen.getByText("Wedding · 12–14 Feb 2027")).toBeTruthy();
  expect(screen.queryByText("Event quote")).toBeNull();
  rerender(
    <EventDetailsScreen {...props} progress={(active) => (active ? "Visible updates" : null)}>
      Inquiry
    </EventDetailsScreen>,
  );
  const details = screen.getByRole("tabpanel");
  details.scrollTop = 80;
  fireEvent.click(screen.getByRole("tab", { name: "Progress updates" }));
  expect(screen.getByText("Visible updates")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "Event details" }));
  expect(screen.getByRole("tabpanel").scrollTop).toBe(80);
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(props.onBack).toHaveBeenCalledOnce();
});
