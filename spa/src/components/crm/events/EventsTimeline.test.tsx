// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { openedFromEvents } from "./returnPosition";
import { EventsTimeline } from "./EventsTimeline";
import type { TimelineEvent } from "../../../utils/lib/crm/timeline";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const props = {
  today: "2026-12-17",
  staffId: "staff",
  scroll: React.createRef<HTMLDivElement>(),
  failed: false,
  empty: <h2>No events yet</h2>,
  retry: vi.fn(),
};
const row: TimelineEvent = {
  id: "event",
  stage: "quote_sent",
  owner_staff_id: "rep",
  owner: { display_name: "Sam Dev" },
  contacts: [{ person: { full_name: "Ani" } }],
  functions: [
    { name: "Reception", position: 1, event_date: "2027-02-01" },
    { name: "Wedding", position: 2, event_date: "2027-01-31" },
  ],
  ownerPhotoUrl: "/portrait",
  visit: { completed: 2, scheduled: true },
  estimatePaise: 0,
};
it("shows an empty result only after a successful read", () => {
  const { rerender } = render(<EventsTimeline {...props} events={undefined} />);
  expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  rerender(<EventsTimeline {...props} events={[]} failed />);
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.queryByText("No events yet")).toBeNull();
  fireEvent.click(screen.getByRole("button"));
  expect(props.retry).toHaveBeenCalledOnce();
  rerender(<EventsTimeline {...props} events={[]} />);
  expect(screen.getByText("No events yet")).toBeTruthy();
});

it("does not borrow a later day for a month-only or unknown anchor", () => {
  const month = { ...row, id: "monthly", functions: [
    { position: 1, name: "Reception", event_date: null, event_month: "2027-02" },
    { position: 2, name: "Wedding", event_date: "2027-03-14" },
  ] };
  const undecided = { ...row, id: "unknown", functions: [
    { position: 1, name: "Haldi", event_date: null },
  ] };
  render(<EventsTimeline {...props} events={[month, undecided]} />);
  const [monthly, unknown] = screen.getAllByRole("link");
  screen.getByRole("heading", { name: "February 2027" });
  screen.getByRole("heading", { name: "Date not decided" });
  expect(monthly.textContent).toContain("Feb2027");
  expect(monthly.textContent).toContain("Day undecided");
  expect(unknown.textContent).toContain("—");
  expect(document.body.textContent).not.toMatch(/14|Invalid date|March/);
});

it("keeps each wedding on one link with its range and real indicators", () => {
  render(<EventsTimeline {...props} events={[row]} />);
  expect(screen.getByRole("heading").textContent).toBe("January 2027");
  const link = screen.getByRole("link");
  expect(link.getAttribute("href")).toBe("/crm/event?id=event&from=events");
  expect(link.textContent).toContain("31– 1 Feb");
  for (const text of ["Ani", "Wedding · 2 functions", "2 visits", "Scheduled", "Quote ₹0", "Quote sent"])
    expect(screen.getByText(text)).toBeTruthy();
  fireEvent.error(link.querySelector("img")!);
  expect(screen.getByRole("img", { name: "Assigned to Sam Dev" }).textContent).toBe("SD");
});

it("restores the same row after a fresh read only for the staff and list entry that opened it", () => {
  const scroll = React.createRef<HTMLDivElement>();
  const renderList = (staffId: string, loaded: boolean) => (
    <div ref={scroll}>
      <EventsTimeline {...props} staffId={staffId} scroll={scroll} events={loaded ? [row] : undefined} />
    </div>
  );
  history.replaceState({ key: "first" }, "");
  const { rerender } = render(renderList("staff", true));
  const link = screen.getByRole("link");
  scroll.current!.scrollTop = 250;
  link.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
  link.addEventListener("click", (e) => e.preventDefault());
  fireEvent.click(link);
  scroll.current!.scrollTop = 0;
  rerender(renderList("staff", false));
  rerender(renderList("other", true));
  expect(document.activeElement).not.toBe(screen.getByRole("link"));
  history.replaceState({ key: "other" }, "");
  rerender(renderList("staff", true));
  expect(document.activeElement).not.toBe(screen.getByRole("link"));
  history.replaceState({ key: "first" }, "");
  const restored = screen.getByRole("link");
  restored.getBoundingClientRect = () => ({ top: 370 }) as DOMRect;
  rerender(renderList("staff", true));
  expect(document.activeElement).toBe(restored);
  expect(scroll.current!.scrollTop).toBe(270);
  // Scrolling up and clearing a filter or loading new results should not
  // reapply the old bookmark or focus the previously selected event.
  restored.blur();
  scroll.current!.scrollTop = 12;
  rerender(renderList("staff", true));
  expect(document.activeElement).not.toBe(restored);
  expect(scroll.current!.scrollTop).toBe(12);
  expect(sessionStorage.getItem("crm-events-position")).toBeNull();

  // Forward captures the current list position, even after earlier restoration.
  history.replaceState({ key: "detail" }, "", restored.getAttribute("href")!);
  window.dispatchEvent(new PopStateEvent("popstate"));
  rerender(renderList("staff", false));
  history.replaceState({ key: "first" }, "", "/crm/events");
  scroll.current!.scrollTop = 0;
  rerender(renderList("staff", true));
  expect(document.activeElement).toBe(screen.getByRole("link"));
  expect(sessionStorage.getItem("crm-events-position")).toBeNull();
});

it("shows only visible rows after filtering a shared-phone search", () => {
  const matchedNames = new Map([["event", ["Kumar"]], ["other", ["Another relative"]]]);
  const { rerender } = render(<EventsTimeline {...props} events={[row]} matchedNames={matchedNames} />);
  expect(screen.getByText("1 event")).toBeTruthy();
  expect(screen.getByRole("link").textContent).toContain("Matched contact · Kumar");
  expect(screen.queryByText(/Another relative/)).toBeNull();
  rerender(<EventsTimeline {...props} events={[]} matchedNames={matchedNames} empty="Reset" />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText("Reset")).toBeTruthy();
});

it("keeps the next event in place when the reviewed event leaves the owner filter", () => {
  const scroll = React.createRef<HTMLDivElement>();
  const next = { ...row, id: "next", functions: [{ ...row.functions[0], event_date: "2027-02-05" }] };
  const list = (events: TimelineEvent[]) => (
    <div ref={scroll}><EventsTimeline {...props} scroll={scroll} events={events} /></div>
  );
  const review = { key: "browser-list", url: location.origin + "/crm/events", index: 0 };
  const detail = { key: "browser-detail", url: location.origin + "/crm/event?id=event&from=events", index: 1 };
  const navigation = { currentEntry: review, entries: () => [review, detail] };
  vi.stubGlobal("navigation", navigation);
  history.replaceState({ key: "review" }, "", review.url);
  const { rerender } = render(list([row, next]));
  const [link, neighbor] = screen.getAllByRole("link");
  link.getBoundingClientRect = () => ({ top: 80 }) as DOMRect;
  neighbor.getBoundingClientRect = () => ({ top: 420 }) as DOMRect;
  link.addEventListener("click", (e) => e.preventDefault());
  fireEvent.click(link);
  rerender(list([next]));
  expect(document.activeElement).toBe(neighbor);
  expect(scroll.current!.scrollTop).toBe(340);

  // Forward can revisit a detail that is no longer in this filtered list.
  const earlier = { ...row, id: "earlier" };
  rerender(list([earlier, next]));
  scroll.current!.getBoundingClientRect = () => ({ top: 0, bottom: 600 }) as DOMRect;
  screen.getAllByRole("link")[0].getBoundingClientRect = () => ({ top: 0, bottom: 70 }) as DOMRect;
  neighbor.getBoundingClientRect = () => ({ top: 80, bottom: 160 }) as DOMRect;
  navigation.currentEntry = detail;
  history.replaceState({ key: "detail" }, "", detail.url);
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(openedFromEvents(props.staffId, row.id)).toBe(true);
  navigation.currentEntry = review;
  history.replaceState({ key: "review" }, "", review.url);
  neighbor.blur();
  neighbor.getBoundingClientRect = () => ({ top: 420 }) as DOMRect;
  scroll.current!.scrollTop = 0;
  rerender(list([earlier, next]));
  expect(document.activeElement).toBe(neighbor);
  expect(scroll.current!.scrollTop).toBe(340);
  scroll.current!.scrollTop = 0;
  rerender(list([row, next]));
  expect(scroll.current!.scrollTop).toBe(0);
});

it.each(["Price too high", "No response"])("shows %s on the Lost link", (lossReason) => {
  render(<EventsTimeline {...props} events={[{ ...row, stage: "lost", lossReason }]} />);
  expect(screen.getByRole("link").textContent).toContain("Wedding · 2 functions · " + lossReason);
});

it("distinguishes historical terms awaiting confirmation from an unanswered price", () => {
  render(<EventsTimeline {...props} events={[{ ...row, estimatePaise: null, quoteNeedsReview: true }]} />);
  expect(screen.getByText("Check quote history")).toBeTruthy();
  expect(screen.queryByText("No quote yet")).toBeNull();
});
