// @vitest-environment jsdom
import React, { useState } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import {
  functionDraft,
  functionSummary,
  orderFunctions,
  functionPeriod,
} from "../../../utils/lib/crm/functions";
import { stubDialog } from "../ui/stubDialog";
import { DraftFunctions, SavedFunctions, type FunctionItem } from "./index";

const wedding = { ...functionDraft(), name: "Wedding", guest_count: "120", event_date: "2027-02-14" };
const sangeet = {
  ...functionDraft(),
  name: "Sangeet",
  guest_count: "100",
  notes: "Family arrives at 5 pm",
  event_date: "2027-02-13",
  start_time: "18:00",
  end_time: "22:00",
  venueNames: ["Meadow Lane"],
  serviceSummary: "DJ, kitchen and valet",
};
const haldi = { ...functionDraft(), name: "Haldi", guest_count: "0", event_date: "2027-02-12" };
const initial = [wedding, sangeet, haldi];
function Draft({
  items = initial,
  onChange = vi.fn(),
}: {
  items?: FunctionItem[];
  onChange?: (items: FunctionItem[]) => void;
}) {
  const [value, set] = useState<FunctionItem[]>(items);
  return (
    <DraftFunctions
      origin="review"
      value={value}
      onChange={(next) => {
        onChange(next);
        set(next);
      }}
    />
  );
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const edit = () => click(/Edit Sangeet/);
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const cards = () => screen.getAllByRole("listitem").map((el) => el.textContent);
const confirm = () =>
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Delete Sangeet?" })).getByRole("button", {
      name: "Delete",
    }),
  );
beforeEach(() => stubDialog());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("orders different days then local times, leaves unknown dates last and preserves ties", () => {
  const early = { ...sangeet, start_time: "07:30" };
  const pending = { ...haldi, event_date: "" };
  expect(orderFunctions([pending, sangeet, early, haldi, wedding])).toEqual([
    haldi,
    early,
    sangeet,
    wedding,
    pending,
  ]);
  expect(functionSummary(initial)).toEqual({
    count: 3,
    names: ["Haldi", "Sangeet", "Wedding"],
    firstDate: haldi.event_date,
    lastDate: wedding.event_date,
  });
  expect(functionPeriod([pending])).toBe("Date pending");
  expect(functionPeriod([sangeet, { ...haldi, event_date: "2026-12-31" }])).toBe(
    "December 2026 – February 2027",
  );
});

it("shows schedule and zeroes, edits one stable key and returns to the reordered cards", async () => {
  const changed = vi.fn();
  render(<Draft onChange={changed} />);
  expect(cards()[0]).toContain("0 guests");
  expect(cards()[1]).toContain("6 pm – 10 pm");
  expect(cards()[1]).toContain(sangeet.notes);
  edit();
  change("Guests", "110");
  change("Date", "2027-03-01");
  await act(async () => {
    click("Done");
  });
  expect(cards()[2]).toContain("110 guests");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("3 functions · February 2027 – March 2027")).toBeTruthy();
  expect(changed).toHaveBeenCalledWith([
    wedding,
    { ...sangeet, guest_count: "110", event_date: "2027-03-01" },
    haldi,
  ]);
});

it("cancels a new function and rejects blank names or fractional guests", async () => {
  render(<Draft items={[]} />);
  click("Add function");
  expect((screen.getByLabelText("Function") as HTMLInputElement).value).toBe("");
  click("Done");
  expect(screen.getByText("Enter a function name.")).toBeTruthy();
  change("Function", "Reception");
  change("Guests", "-1.5");
  click("Done");
  expect(screen.getByText(/whole number/)).toBeTruthy();
  click("Back");
  click("Add function");
  change("Function", "Custom party");
  await act(async () => {
    click("Done");
  });
  expect(cards()[0]).toContain("Guests pending");
});

it("confirms the committed details, keeps working changes on Cancel, discards them on Back", () => {
  render(<Draft />);
  edit();
  change("Function", "Other");
  change("Date", "2028-01-12");
  click("Delete");
  const sheet = within(screen.getByRole("dialog", { name: "Delete Sangeet?" }));
  expect(sheet.getByText(/13 Feb 2027/)).toBeTruthy();
  expect(sheet.getByText("Meadow Lane")).toBeTruthy();
  click("Cancel");
  expect((screen.getByLabelText("Function") as HTMLInputElement).value).toBe("Other");
  click("Back");
  expect(cards()[1]).toContain("Sangeet");
});

it("restores the identical item and its choices only within five seconds", async () => {
  vi.useFakeTimers();
  const changed = vi.fn();
  render(<Draft onChange={changed} />);
  edit();
  change("Guests", "222");
  click("Delete");
  await act(async () => {
    confirm();
  });
  expect(cards()).toHaveLength(2);
  expect(cards()[1]).toContain("2Wedding");
  act(() => vi.advanceTimersByTime(4999));
  await act(async () => {
    click("Undo");
  });
  expect(changed.mock.lastCall?.[0][1]).toBe(sangeet);
  expect(cards()[1]).toContain("DJ, kitchen and valet");
  edit();
  click("Delete");
  await act(async () => {
    confirm();
  });
  act(() => vi.advanceTimersByTime(5000));
  expect(screen.queryByText("Undo")).toBeNull();
  expect(cards()).toHaveLength(2);
});

const client = {
  auth: { getSession: async () => ({ data: { session: { access_token: "test", user: { id: "demo" } } } }) },
} as unknown as SupabaseClient;
const event = {
  id: crypto.randomUUID(),
  revision: 6,
  functions: initial.map((row) => ({ ...row, id: row.key, guest_count: Number(row.guest_count) })),
} as unknown as EventRecord;

it("locks a double tap to the opened revision, retains input on conflicts and clears it on record switch", async () => {
  const refresh = vi.fn();
  const fetch = vi.fn().mockResolvedValue({ status: 409, ok: false });
  vi.stubGlobal("fetch", fetch);
  const view = (record: EventRecord) => (
    <SavedFunctions authUserId="demo" client={client} event={record} recheck={vi.fn()} onChanged={refresh} />
  );
  const { rerender } = render(view(event));
  edit();
  change("Guests", "110");
  rerender(view({ ...event, revision: 7 }));
  await act(async () => {
    click("Save changes");
    click("Save changes");
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    revision: 6,
    action: "edit",
    functionId: sangeet.key,
    value: { guest_count: 110 },
  });
  expect(screen.getByRole("alert").textContent).toContain("event changed");
  expect((screen.getByLabelText("Guests") as HTMLInputElement).value).toBe("110");
  rerender(view({ ...event, id: crypto.randomUUID(), functions: [event.functions[1]] }));
  expect(screen.queryByRole("dialog")).toBeNull();
  edit();
  expect(screen.queryByText("Delete")).toBeNull();
});

it("refreshes after confirmed delete and sends only the selected ID and returned revision on Undo", async () => {
  const refresh = vi.fn();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ revision: 7 }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ revision: 8 }) });
  vi.stubGlobal("fetch", fetch);
  const view = (record: EventRecord) => (
    <SavedFunctions authUserId="demo" client={client} event={record} recheck={vi.fn()} onChanged={refresh} />
  );
  const { rerender } = render(view(event));
  edit();
  click("Delete");
  await act(async () => {
    confirm();
  });
  rerender(view({ ...event, revision: 7, functions: event.functions.filter((f) => f.id !== sangeet.key) }));
  await act(async () => {
    click("Undo");
  });
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    action: "restore",
    revision: 7,
    eventId: event.id,
    functionId: sangeet.key,
  });
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("keeps the editor form independent from the intake form", async () => {
  const advance = vi.fn((e) => e.preventDefault());
  render(
    <div>
      <form onSubmit={advance}>
        <Draft />
      </form>
    </div>,
  );
  edit();
  expect(document.querySelector("form form")).toBeNull();
  change("Guests", "85");
  await act(async () => {
    click("Done");
  });
  expect(cards()[1]).toContain("85 guests");
  expect(advance).not.toHaveBeenCalled();
});

it("rechecks approval on denied deletion without claiming success or losing edits", async () => {
  const recheck = vi.fn();
  const refresh = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 403, ok: false }));
  render(
    <SavedFunctions authUserId="demo" event={event} client={client} recheck={recheck} onChanged={refresh} />,
  );
  edit();
  change("Guests", "130");
  click("Delete");
  await act(async () => {
    confirm();
  });
  expect(recheck).toHaveBeenCalledOnce();
  expect(refresh).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toContain("access");
  expect(screen.queryByText("Undo")).toBeNull();
  click("Cancel");
  expect((screen.getByLabelText("Guests") as HTMLInputElement).value).toBe("130");
  expect(cards()).toHaveLength(3);
});

it("warns after a committed save if refreshing the record fails", async () => {
  const refresh = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ revision: 7 }) }));
  render(
    <SavedFunctions authUserId="demo" event={event} client={client} recheck={vi.fn()} onChanged={refresh} />,
  );
  edit();
  change("Guests", "120");
  await act(async () => {
    click("Save changes");
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("Saved. Reload");
  await act(async () => {
    click("Reload event");
  });
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("never forwards an edit under a replacement session", async () => {
  const recheck = vi.fn();
  vi.stubGlobal("fetch", vi.fn());
  render(
    <SavedFunctions
      authUserId="former"
      event={event}
      client={client}
      recheck={recheck}
      onChanged={vi.fn()}
    />,
  );
  edit();
  await act(async () => {
    click("Save changes");
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(recheck).toHaveBeenCalledOnce();
});
