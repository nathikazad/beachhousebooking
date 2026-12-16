// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { EventDetailsScreen } from "./EventDetailsScreen";

afterEach(cleanup);
it("uses calendar days, distinguishes a zero estimate and keeps the same details while reading updates", () => {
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
    indicators: { estimatePaise: 0, visit: null, ownerPhotoUrl: null },
    scroll: React.createRef<HTMLDivElement>(),
    onBack: vi.fn(),
  };
  const { rerender } = render(<EventDetailsScreen {...props}>Inquiry</EventDetailsScreen>);
  expect(screen.queryByRole("tab")).toBeNull();
  expect(screen.getByText("Wedding · 12–14 Feb 2027")).toBeTruthy();
  expect(screen.getByText("₹0")).toBeTruthy();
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
