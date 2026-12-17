// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { functionChoices } from "../../../utils/lib/crm/functionChoices";
import { quoteBook, type SavedPackage } from "../../../utils/lib/crm/quoteHistory";
import { plainOption } from "../../../utils/lib/crm/quotes";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { stubDialog } from "../ui/stubDialog";
import { BookingHandoff } from "./BookingHandoff";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reception = {
  id: "r",
  event_id: "event",
  position: 1,
  name: "Reception",
  event_date: "2027-02-12",
  start_time: "17:00:00",
  end_time: "23:30:00",
  guest_count: null,
  notes: null,
  stays: [],
  choices: { ...functionChoices(), function_id: "r", venues: ["Annex"], service_notes: "Private" },
};
const wedding = {
  id: "w",
  stays: [],
  choices: null,
  event_id: "event",
  position: 2,
  name: "Wedding",
  event_date: "2027-02-11",
  start_time: null,
  end_time: "12:00:00",
  guest_count: 70,
  notes: null,
};
const created = { created_by: "staff", created_at: "2026-12-17T00:00:00Z" };
const customer = { ...created, id: "person", full_name: "Demo", phone_e164: "+919876543210" };
const contact = {
  id: "contact",
  event_id: "event",
  person_id: customer.id,
  person: customer,
  is_primary: true,
  relationship: null,
  responsibilities: null,
};
const event: EventRecord = {
  ...created,
  id: "event",
  updated_at: created.created_at,
  updated_by: "staff",
  owner_staff_id: "staff",
  owner: { display_name: "Demo Rep" },
  received_on: "2026-12-17",
  channel: "call",
  referral_source: null,
  form_number: "Private-0007/A",
  bride_name: "Private bride",
  next_promise: null,
  request_id: "request",
  request_hash: "hash",
  stage: "quote_sent",
  revision: 1,
  current_quote_version_id: null,
  packages: [],
  estimate_paise: 850000,
  notes: "Private",
  budget_paise: 950000,
  contacts: [contact],
  functions: [reception, wedding],
  follow_ups: [],
};
const props = {
  event,
  coveredFunctionIds: [],
  refresh: "ready" as const,
  onRetry: vi.fn(),
  onDismiss: vi.fn(),
};
const summary = () => screen.getByText(/^Customer:/).textContent!;
const copy = () => fireEvent.click(screen.getByRole("button", { name: "Copy summary" }));

it("keeps proposed packages private and copies only the rep's agreement without writing a booking", async () => {
  stubDialog();
  const request = vi.fn();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const packages: SavedPackage[] = ["Garden", "Villa"].map((name, index) => {
    const id = "option-" + index;
    return {
      id,
      versions: [
        {
          ...plainOption(850000 + index, name, id),
          id: "version-" + index,
          event_id: event.id,
          version: 1,
          actor_staff_id: "staff",
          actor: event.owner,
          created_at: created.created_at,
          gst: "extra_18",
          extras: [{ name: "Lighting", price_paise: 7500 }],
          deposit_paise: 50000,
          deposit_terms: "Return after inspection",
          revision_note: "Private concession",
        },
      ],
    };
  });
  const proposed = {
    ...event,
    stage: "new_inquiry",
    packages,
    quotes: quoteBook(packages, "version-0"),
    current_quote_version_id: "version-0",
    next_promise: "Private follow-up",
  };
  const before = structuredClone(proposed);
  render(<BookingHandoff {...props} event={proposed} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /Reception/ }));
  const unknown = summary();
  expect(unknown).toContain("Agreed quote for selected functions: Unknown");
  expect(unknown).not.toMatch(/₹|GST|Garden|Villa|Lighting|inspection|Private/);
  expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "7100.05" } });
  copy();
  await screen.findByText("Summary copied");
  expect(writeText).toHaveBeenCalledWith(unknown.replace(/Unknown$/, "₹7,100.05"));
  expect(screen.getByRole("link").getAttribute("href")).toBe("/protected/booking/create");
  expect(proposed).toEqual(before);
  expect(request).not.toHaveBeenCalled();
});

it("scopes the agreed amount to the selection, independently of sent offers or estimates", async () => {
  stubDialog();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<BookingHandoff {...props} />);
  expect(screen.queryByRole("link")).toBeNull();
  const first = screen.getByRole("checkbox", { name: /Wedding · Thu 11 Feb 2027 · Until noon IST/ });
  const second = screen.getByRole("checkbox", { name: /Reception · Fri 12 Feb 2027 · 5 pm – 11:30 pm IST/ });
  fireEvent.click(second);
  expect(summary()).toContain("Venues: Annex");
  expect(summary()).toContain("Agreed quote for selected functions: Unknown");
  expect(summary()).not.toMatch(/Wedding|₹|Private/);
  const amount = screen.getByRole("textbox");
  fireEvent.change(amount, { target: { value: "-1" } });
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.queryByText("Copy summary")).toBeNull();
  fireEvent.change(amount, { target: { value: "12,34,567.89" } });
  expect(summary()).toContain("₹12,34,567.89");
  copy();
  await screen.findByText("Summary copied");
  expect(writeText).toHaveBeenCalledWith(summary());
  fireEvent.click(first);
  expect(screen.queryByText("Summary copied")).toBeNull();
  expect(summary()).toMatch(/Wedding[\s\S]+Reception/);
  expect(summary()).not.toContain("₹");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "0" } });
  expect(summary()).toContain("₹0");
});

it("offers the remaining function only, keeping active links visible and handling no work", () => {
  stubDialog();
  const { rerender } = render(<BookingHandoff {...props} coveredFunctionIds={["r"]} />);
  expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /Already linked/ }).disabled).toBe(true);
  expect(summary()).toContain("Wedding");
  expect(summary()).not.toContain("Reception");
  rerender(<BookingHandoff {...props} coveredFunctionIds={["r", "w"]} />);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText(/All functions are already linked/)).toBeTruthy();
  rerender(<BookingHandoff {...props} event={{ ...event, functions: [] }} />);
  expect(screen.getByText(/Add a function/)).toBeTruthy();
  expect(screen.queryByRole("link")).toBeNull();
});

it("offers manual copy on denial and ignores late clipboard success for a different selection", async () => {
  stubDialog();
  let finish!: () => void;
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(Error())
    .mockReturnValueOnce(new Promise<void>((r) => (finish = r)));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<BookingHandoff {...props} />);
  const [first, second] = screen.getAllByRole("checkbox");
  fireEvent.click(first);
  const text = summary();
  copy();
  expect((await screen.findByRole("alert")).textContent).toContain("manually");
  const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Summary for manual copy" });
  expect(field.readOnly).toBe(true);
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe(text);
  expect(field.selectionStart).toBe(0);
  expect(field.selectionEnd).toBe(text.length);
  copy();
  fireEvent.click(second);
  await act(async () => finish());
  expect(screen.queryByText("Summary copied")).toBeNull();
});

it("ignores a late clipboard denial after refreshing the same selection", async () => {
  stubDialog();
  let deny!: () => void;
  const pending = new Promise<void>((_, reject) => (deny = () => reject(Error())));
  vi.stubGlobal("navigator", { clipboard: { writeText: () => pending } });
  const { rerender } = render(<BookingHandoff {...props} coveredFunctionIds={["r"]} />);
  copy();
  rerender(<BookingHandoff {...props} refresh="loading" />);
  rerender(<BookingHandoff {...props} coveredFunctionIds={["r"]} />);
  await act(async () => deny());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByLabelText("Summary for manual copy")).toBeNull();
  expect(summary()).toContain("Wedding");
});

it("preselects on the first successful read and keeps the quote through unrelated renumbering", () => {
  stubDialog();
  const { rerender } = render(<BookingHandoff {...props} refresh="loading" />);
  const initial = { ...event, functions: [reception] };
  rerender(<BookingHandoff {...props} event={initial} />);
  expect(summary()).toContain("1. Reception");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "1250" } });
  rerender(<BookingHandoff {...props} event={initial} refresh="failed" />);
  expect(screen.queryByText(/Customer: Demo/)).toBeNull();
  expect(screen.queryByText("Copy summary")).toBeNull();
  rerender(<BookingHandoff {...props} event={{ ...event, revision: 2, notes: "Updated" }} />);
  expect(summary()).toContain("2. Reception");
  expect(summary()).not.toContain("Wedding");
  expect(summary()).toContain("₹1,250");
  expect(screen.queryByRole("alert")).toBeNull();
});

it.each(["deleted", "covered"])("does not switch or revive a %s selection", (change) => {
  stubDialog();
  const { rerender } = render(<BookingHandoff {...props} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /Reception/ }));
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "400" } });
  const functions = change === "deleted" ? [wedding] : event.functions;
  rerender(
    <BookingHandoff
      {...props}
      event={{ ...event, revision: 2, functions }}
      coveredFunctionIds={change === "covered" ? ["r"] : []}
    />,
  );
  expect(screen.getByRole("alert").textContent).toContain("changed");
  expect(screen.queryByRole("checkbox", { checked: true })).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  rerender(<BookingHandoff {...props} event={{ ...event, revision: 3 }} />);
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: /Reception/ }));
  expect(summary()).not.toContain("₹");
});

it("flags updated function and customer details and discards the old amount each time", () => {
  stubDialog();
  const { rerender } = render(<BookingHandoff {...props} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /Reception/ }));
  const moved = { ...reception, choices: { ...reception.choices, venues: ["Meadow Lane"] } };
  const updated = { ...event, revision: 2, functions: [moved, wedding] };
  const renamed = { ...contact, person: { ...customer, full_name: "New name" } };
  for (const next of [updated, { ...updated, revision: 3, contacts: [renamed] }]) {
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "600" } });
    expect(summary()).toContain("₹600");
    rerender(<BookingHandoff {...props} event={next} />);
    expect(screen.getByRole("alert").textContent).toContain("before copying");
    expect(summary()).toContain("Venues: Meadow Lane");
    expect(summary()).not.toContain("₹");
  }
  expect(summary()).toContain("Customer: New name");
  expect(summary()).not.toContain("Demo");
});

it("rechecks agreement when the primary changes even if both customers share a phone", () => {
  stubDialog();
  const { rerender } = render(<BookingHandoff {...props} coveredFunctionIds={["w"]} />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "1250" } });
  const other = {
    ...contact,
    id: "other-contact",
    person_id: "other",
    person: { ...customer, id: "other", full_name: "Pat" },
    responsibilities: "Private arrangements",
    is_primary: false,
  };
  const revised = {
    ...event,
    revision: 2,
    functions: [
      { ...reception, choices: { ...reception.choices, service_notes: "Private change" } },
      wedding,
    ],
    contacts: [contact, other],
  };
  rerender(<BookingHandoff {...props} coveredFunctionIds={["w"]} event={revised} />);
  expect(summary()).toContain("₹1,250");
  expect(summary()).not.toMatch(/Pat|Private|Wedding/);
  const contacts = [
    { ...contact, is_primary: false },
    { ...other, is_primary: true },
  ];
  rerender(
    <BookingHandoff {...props} coveredFunctionIds={["w"]} event={{ ...revised, revision: 3, contacts }} />,
  );
  expect(screen.getByRole("alert").textContent).toContain("before copying");
  expect(summary()).toContain("Customer: Pat");
  expect(summary()).toContain("Venues: Annex");
  expect(summary()).not.toMatch(/Demo|Private|Wedding|₹/);
});
