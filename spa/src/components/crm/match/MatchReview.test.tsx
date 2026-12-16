// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Matches } from "../../../utils/lib/crm/matching";
import { MatchReview } from "./MatchReview";

afterEach(cleanup);
const meera = { key: "bride", full_name: "Meera Iyer", phone: "9876543210" };
const nisha = { key: "planner", full_name: "Nisha", phone: "9123456789" };
const wedding = {
  id: "wedding",
  primary: "Meera Iyer",
  owner: "Tejas",
  revision: 2,
  stage: "new_inquiry" as const,
  people: [{ id: "m", relationship: "Bride" }],
  functions: [{ name: "Wedding", date: "2027-02-14", venues: ["Glass House", "Annex"] }],
};
const matches: Matches = {
  snapshot: "review",
  people: [
    { id: "m", name: "Meera Iyer", phone: "+919876543210" },
    { id: "n", name: "Nisha", phone: "+919123456789" },
  ],
  events: [
    wedding,
    {
      ...wedding,
      id: "other",
      primary: "Ravi",
      owner: "Yasmin",
      people: [{ id: "n", relationship: "Planner" }],
      functions: [{ name: "Sangeet", date: null, venues: [] }],
    },
  ],
};
const props = () => ({
  contacts: [meera, nisha],
  matches,
  functions: [{ name: "Reception" }],
  onBack: vi.fn(),
  onCorrect: vi.fn(),
  onContinue: vi.fn(),
});
const update = () => screen.getByRole("button", { name: "Update existing event" }) as HTMLButtonElement;
const create = () => screen.getByRole("button", { name: "Create a separate event" }) as HTMLButtonElement;

it("shows all candidates, requires independent decisions and submits only the chosen event", async () => {
  const user = userEvent.setup();
  const review = props();
  render(<MatchReview {...review} />);
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  expect(screen.getByText("Wedding · 14 Feb 2027 · Glass House, Annex")).toBeTruthy();
  expect(screen.getByText("Sangeet · Date unknown · Venue unknown")).toBeTruthy();
  expect(screen.queryByText(/9876543210/)).toBeNull();
  await user.click(screen.getByText("Use Meera Iyer"));
  expect(create().disabled).toBe(true);
  await user.click(screen.getByText("Use Nisha"));
  expect(create().disabled).toBe(false);
  expect(update().disabled).toBe(true);
  await user.click(screen.getByRole("radio", { name: /Yasmin/ }));
  await user.click(update());
  expect(review.onContinue).toHaveBeenCalledWith({
    snapshot: "review",
    people: [
      { key: "bride", kind: "existing", personId: "m" },
      { key: "planner", kind: "existing", personId: "n" },
    ],
    event: { kind: "update", eventId: "other", revision: 2 },
  });
});

it("keeps two relatives distinct and allows a separate celebration after an event selection", async () => {
  const user = userEvent.setup();
  const review = props();
  render(
    <MatchReview
      {...review}
      contacts={[meera, { ...nisha, phone: meera.phone }]}
      matches={{ ...matches, events: [wedding], people: [matches.people[0]] }}
    />,
  );
  const relative = within(screen.getByRole("group", { name: "Who is Nisha?" }));
  await user.click(screen.getAllByText("Use Meera Iyer")[0]);
  expect((relative.getByRole("radio", { name: /already chosen/ }) as HTMLInputElement).disabled).toBe(true);
  await user.click(relative.getByText(/Add Nisha/));
  await user.click(screen.getByRole("radio", { name: /Tejas/ }));
  await user.click(create());
  expect(review.onContinue).toHaveBeenCalledWith({
    snapshot: "review",
    people: [
      { key: "bride", kind: "existing", personId: "m" },
      { key: "planner", kind: "new" },
    ],
    event: { kind: "create" },
  });
});

it("clears choices on refresh, keeps closed events read only and returns the right contact key", async () => {
  const user = userEvent.setup();
  const review = props();
  const { rerender } = render(<MatchReview {...review} />);
  await user.click(screen.getByText("Use Nisha"));
  await user.click(screen.getByRole("radio", { name: /Yasmin/ }));
  rerender(
    <MatchReview
      {...review}
      matches={{ ...matches, snapshot: "fresh", events: [{ ...wedding, stage: "lost" }] }}
    />,
  );
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  expect((screen.getByRole("radio", { name: /Lost/ }) as HTMLInputElement).disabled).toBe(true);
  await user.click(screen.getAllByText("Check phone number")[1]);
  expect(review.onCorrect).toHaveBeenCalledWith("planner");
  await user.click(screen.getByText("Cancel"));
  await user.click(screen.getByRole("button", { name: "Back" }));
  expect(review.onBack).toHaveBeenCalledTimes(2);
  expect(review.onContinue).not.toHaveBeenCalled();
});
