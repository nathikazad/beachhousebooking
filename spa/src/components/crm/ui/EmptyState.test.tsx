// @vitest-environment jsdom
import React from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EmptyState } from "./EmptyState";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("plays each illustration's entrance once per load, then shows it still", () => {
  vi.useFakeTimers();
  const today = () => render(<EmptyState tab="today" onAction={() => {}} />).container.firstElementChild!;

  const first = today();
  expect(first.hasAttribute("data-intro")).toBe(true);
  act(() => vi.advanceTimersByTime(1400));
  // Re-attaching the page must not restart a finished entrance.
  expect(first.hasAttribute("data-intro")).toBe(false);
  cleanup();

  expect(today().hasAttribute("data-intro")).toBe(false);
  cleanup();
  const events = render(<EmptyState tab="events" onAction={() => {}} />).container.firstElementChild!;
  expect(events.hasAttribute("data-intro")).toBe(true);
});
