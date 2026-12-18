// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { plainQuote } from "../../../utils/lib/crm/quotes";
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
  quote_state: "empty" as const,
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
  hasInquiryDetails: false,
  pricing: { budget: "" },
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
  expect(screen.queryByText(/paper form number/)).toBeNull();
  expect(screen.getByText("Wedding · 14 Feb 2027 · Glass House, Annex")).toBeTruthy();
  expect(screen.getByText("Sangeet · Date not decided · Venue unknown")).toBeTruthy();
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
  expect(screen.getByText("Closed events")).toBeTruthy();
  expect(screen.queryByText("Update existing event")).toBeNull();
  await user.click(screen.getAllByText("Check phone number")[1]);
  expect(review.onCorrect).toHaveBeenCalledWith("planner");
  await user.click(screen.getByText("Cancel"));
  await user.click(screen.getByRole("button", { name: "Back" }));
  expect(review.onBack).toHaveBeenCalledTimes(2);
  expect(review.onContinue).not.toHaveBeenCalled();
});

it("labels every stage and only allows updates to New inquiry and Quote sent", async () => {
  const user = userEvent.setup();
  const review = props();
  const events = (["new_inquiry", "quote_sent", "lost", "converted"] as const).map((stage) => ({
    ...wedding,
    id: stage,
    stage,
  }));
  render(<MatchReview {...review} matches={{ ...matches, events }} />);
  const radio = (name: RegExp) => screen.getByRole("radio", { name }) as HTMLInputElement;
  await user.click(radio(/Use Meera/));
  await user.click(radio(/Use Nisha/));
  for (const stage of [/Lost · Closed/, /Converted · Closed/]) {
    const closed = radio(stage);
    expect(closed.disabled).toBe(true);
    await user.click(closed);
    expect(closed.checked).toBe(false);
    expect(update().disabled).toBe(true);
  }
  expect(create().disabled).toBe(false);
  for (const stage of [/New inquiry/, /Quote sent/]) {
    const open = radio(stage);
    expect(open.disabled).toBe(false);
    await user.click(open);
    expect(open.checked).toBe(true);
    expect(update().disabled).toBe(false);
  }
  await user.click(update());
  expect(review.onContinue).toHaveBeenCalledWith(
    expect.objectContaining({ event: { kind: "update", eventId: "quote_sent", revision: 2 } }),
  );
});

it("orders saved and incoming function summaries without reordering the match decision", () => {
  const functions = [
    { name: "Dinner", event_date: "2027-02-13", start_time: "20:00" },
    { name: "Welcome", event_date: "2027-02-13", start_time: "12:00" },
    { name: "Reception", event_month: "2027-02" },
  ];
  const existing = [
    ...wedding.functions,
    { name: "Haldi", date: "2027-02-12", venues: [] },
    { name: "Brunch", date: null, month: "2027-03", venues: ["Blue House"] },
  ];
  render(
    <MatchReview
      {...props()}
      matches={{ ...matches, events: [{ ...wedding, functions: existing }] }}
      functions={functions}
    />,
  );
  expect(screen.getAllByText(/ · \d+ Feb 2027/).map((el) => el.textContent?.split(" · ")[0])).toEqual([
    "Haldi",
    "Wedding",
    "Welcome",
    "Dinner",
  ]);
  screen.getByText("Brunch · March 2027 · Blue House");
  screen.getByText("Reception · February 2027");
  expect(existing[0].name).toBe("Wedding");
  expect(functions[0].name).toBe("Dinner");
});

it("requires a deliberate decision before leaving out an incoming quote on a matched event", async () => {
  const user = userEvent.setup();
  const review = props();
  const priced = { ...matches, events: matches.events.map((e) => ({ ...e, quote_state: "current" as const })) };
  render(<MatchReview {...review} matches={priced} pricing={{ ...review.pricing, quote: plainQuote(0) }} />);
  await user.click(screen.getByText("Use Meera Iyer"));
  await user.click(screen.getByText("Use Nisha"));
  await user.click(screen.getByRole("radio", { name: /Tejas/ }));
  expect(update().disabled).toBe(true);
  expect(create().disabled).toBe(false);
  await user.click(screen.getByRole("checkbox", { name: /Keep the saved quote/ }));
  expect(update().disabled).toBe(false);
  await user.click(screen.getByRole("radio", { name: /Yasmin/ }));
  expect(update().disabled).toBe(true);
  await user.click(screen.getByRole("checkbox", { name: /Keep the saved quote/ }));
  await user.click(update());
  expect(review.onContinue).toHaveBeenCalledWith(
    expect.objectContaining({
      event: { kind: "update", eventId: "other", revision: 2, keep_quote: true },
    }),
  );
});
