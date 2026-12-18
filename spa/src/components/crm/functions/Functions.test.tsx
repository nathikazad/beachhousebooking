// @vitest-environment jsdom
import React, { useState } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseFunctionChange } from "../../../utils/lib/crm/contracts";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import {
  functionDraft,
  functionSummary,
  orderFunctions,
  functionPeriod,
} from "../../../utils/lib/crm/functions";
import { stubDialog } from "../ui/stubDialog";
import { ModalVisibility } from "../ui/feedback";
import { dismissFunctionDialog, DraftFunctions, SavedFunctions, type FunctionItem } from "./index";

const wedding = { ...functionDraft(), name: "Wedding", guest_count: "120", event_date: "2027-02-14" };
const sangeet: FunctionItem = {
  ...functionDraft(),
  name: "Sangeet",
  guest_count: "100",
  notes: "Family arrives at 5 pm",
  event_date: "2027-02-13",
  event_month: null,
  start_time: "18:00",
  end_time: "22:00",
  choices: { ...wedding.choices, venues: ["Meadow Lane"], dj: "yes", kitchen: "yes", valet: "yes" },
};
const haldi = { ...functionDraft(), name: "Haldi", guest_count: "0", event_date: "2027-02-12" };
const initial = [wedding, sangeet, haldi];
function Draft({
  items = initial,
  editorHost,
  onChange = vi.fn(),
}: {
  items?: FunctionItem[];
  editorHost?: React.RefObject<HTMLDivElement>;
  onChange?: (items: FunctionItem[]) => void;
}) {
  const [value, set] = useState<FunctionItem[]>(items);
  return (
    <DraftFunctions
      origin="review"
      editorHost={editorHost}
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
const picker = () => within(screen.getByRole("dialog", { name: "Function date" }));
const mode = (label: string) => fireEvent.click(picker().getByRole("radio", { name: label }));
const applyDate = () => fireEvent.click(picker().getByRole("button", { name: "Done" }));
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
  expect(functionPeriod([pending])).toBeNull();
  expect(functionPeriod([sangeet, { ...haldi, event_date: "2026-12-31" }])).toBe(
    "December 2026 – February 2027",
  );
});

it("starts with an unselected Exact date in the current India month and supports keyboard selection", async () => {
  vi.setSystemTime(new Date("2027-12-31T18:30:00Z"));
  render(<Draft items={[]} />);
  click("Add function");
  expect(screen.queryByLabelText("Start time (IST)")).toBeNull();
  click("Date");
  picker().getByRole("radio", { name: "Exact date", checked: true });
  picker().getByText("January 2028");
  expect(picker().queryByRole("button", { pressed: true })).toBeNull();
  expect(picker().getByRole("button", { name: "Done" }).matches(":disabled")).toBe(true);
  click("Previous month");
  const first = picker().getByRole("button", { name: /, 1 December 2027$/ });
  first.focus();
  await userEvent.keyboard("{ArrowDown}{ArrowRight}{Enter}");
  picker().getByRole("button", { name: /, 9 December 2027$/, pressed: true });
  applyDate();
  screen.getByText("9 Dec 2027");
  expect(document.activeElement).toBe(screen.getByLabelText("Date"));
  expect(screen.getByLabelText("Start time (IST)")).toHaveProperty("value", "");
});

it("stages downgrades until Done, keeps the editor through Back and clears old times only on commit", async () => {
  const changed = vi.fn();
  render(<Draft onChange={changed} />);
  edit();
  click("Date");
  mode("Not decided");
  click("Cancel");
  expect(document.activeElement).toBe(screen.getByLabelText("Date"));
  expect(screen.getByLabelText("Start time (IST)")).toHaveProperty("value", "18:00");
  click("Date");
  mode("Month only");
  click("Next year");
  click("February 2028");
  act(() => { expect(dismissFunctionDialog()).toBe(true); });
  expect(screen.getByLabelText("End time (IST)")).toHaveProperty("value", "22:00");
  click("Date");
  mode("Month only");
  click("Next year");
  click("February 2028");
  applyDate();
  expect(screen.getByLabelText("Date").textContent).toContain("February 2028");
  expect(screen.queryByLabelText("Start time (IST)")).toBeNull();
  click("Date");
  mode("Exact date");
  picker().getByText("February 2028");
  expect(picker().queryByRole("button", { pressed: true })).toBeNull();
  click(/, 29 February 2028$/);
  applyDate();
  expect(screen.getByLabelText("Start time (IST)")).toHaveProperty("value", "");
  expect(screen.getByLabelText("End time (IST)")).toHaveProperty("value", "");
  expect(changed).not.toHaveBeenCalled();
  await act(async () => click("Done"));
  expect(changed).toHaveBeenCalledWith([
    wedding, { ...sangeet, event_date: "2028-02-29", start_time: "", end_time: "" }, haldi,
  ]);
});

it.each([
  { event_date: "2027-02-13", event_month: null, label: "13 Feb 2027" },
  { event_date: "", event_month: "2027-03", label: "March 2027" },
  { event_date: "", event_month: null, label: "Not decided" },
])("seeds only the preceding date once on Add for $label", async ({ label, ...date }) => {
  const source = { ...sangeet, ...date, ...(!date.event_date && { start_time: "", end_time: "" }) };
  const changed = vi.fn();
  render(<Draft items={[wedding, source]} onChange={changed} />);
  click("Add function");
  expect(screen.getByLabelText("Date").textContent).toContain(label);
  expect(screen.getByLabelText("Guests")).toHaveProperty("value", "");
  expect(screen.queryByDisplayValue("18:00")).toBeNull();
  expect(screen.queryByRole("checkbox", { checked: true })).toBeNull();
  change("Function", "Dinner");
  await act(async () => click("Done"));
  const added = changed.mock.calls[0][0][2];
  expect(added.key).not.toBe(source.key);
  expect(added).toEqual({ ...functionDraft(), key: added.key, name: "Dinner", ...date });
  edit();
  click("Date");
  mode("Not decided");
  applyDate();
  await act(async () => click("Done"));
  expect(changed.mock.calls[1][0][2]).toEqual(added);
  expect(changed.mock.calls[1][0][1]).toMatchObject({ event_date: "", event_month: null, start_time: "", end_time: "" });
});

it("shows schedule and zeroes, edits one stable key and returns to the reordered cards", async () => {
  const changed = vi.fn();
  render(<Draft onChange={changed} />);
  expect(cards()[0]).toContain("0 guests");
  expect(cards()[1]).toContain("6 pm – 10 pm IST");
  expect(cards()[1]).not.toContain(sangeet.notes);
  edit();
  change("Guests", "110");
  click("Date");
  click("Next month");
  click(/, 1 March 2027$/);
  applyDate();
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

it("keeps native time edits across Tab and submits both on Done", async () => {
  const user = userEvent.setup();
  const changed = vi.fn();
  render(<Draft onChange={changed} />);
  edit();
  const start = screen.getByLabelText("Start time (IST)");
  const end = screen.getByLabelText("End time (IST)");
  expect(start).toHaveProperty("type", "time");
  expect(end).toHaveProperty("type", "time");
  start.focus();
  change("Start time (IST)", "18:30");
  await user.tab();
  expect(document.activeElement).toBe(end);
  change("End time (IST)", "21:45");
  await user.tab();
  expect(screen.getByLabelText("Start time (IST)")).toHaveProperty("value", "18:30");
  expect(screen.getByLabelText("End time (IST)")).toHaveProperty("value", "21:45");
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(changed).toHaveBeenCalledWith(
    expect.arrayContaining([{ ...sangeet, start_time: "18:30", end_time: "21:45" }]),
  );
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
  click("Date");
  mode("Month only");
  click("Next year");
  click("January 2028");
  applyDate();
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

function overnightEvent(): EventRecord {
  const row = event.functions[1];
  return {
    ...event,
    functions: [
      {
        ...row,
        choices: { ...sangeet.choices, function_id: row.id, stay_requested: "yes" },
      },
    ],
  };
}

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
  rerender(
    view({ ...event, revision: 7, functions: event.functions.map((row) => ({ ...row, guest_count: 145 })) }),
  );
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
  expect(document.activeElement).toBe(screen.getByRole("alert"));
  await userEvent.setup().tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Reopen latest" }));
  expect((screen.getByLabelText("Guests") as HTMLInputElement).value).toBe("110");
  expect(screen.getByLabelText("Guests").matches(":disabled")).toBe(true);
  expect(within(screen.getByRole("group", { name: "DJ" })).getByRole("radio", { name: "Yes" }).matches(":disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Save changes" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Delete" }).hasAttribute("disabled")).toBe(true);
  fireEvent.submit(screen.getByLabelText("Guests").closest("form")!);
  expect(fetch).toHaveBeenCalledOnce();
  click("Reopen latest");
  expect(screen.getByDisplayValue("145")).toBeTruthy();
  change("Guests", "150");
  await act(async () => {
    click("Save changes");
  });
  expect(parseFunctionChange(JSON.parse(fetch.mock.calls[1][1].body))).toMatchObject({
    revision: 7,
    functionId: sangeet.key,
    value: { guest_count: 150 },
  });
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
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Undo" }));
  rerender(view({ ...event, revision: 7, functions: event.functions.filter((f) => f.id !== sangeet.key) }));
  await userEvent.setup().keyboard("{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /Edit Haldi/ }));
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
  const editorHost = React.createRef<HTMLDivElement>();
  render(
    <div ref={editorHost}>
      <form onSubmit={advance}>
        <Draft editorHost={editorHost} />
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
  change("Guests", "90");
  await act(async () => {
    click("Save changes");
  });
  expect(fetch).not.toHaveBeenCalled();
  expect(recheck).toHaveBeenCalledOnce();
});

function saved(
  record = event,
  refresh: () => void | Promise<void> = vi.fn(),
  booking: Pick<React.ComponentProps<typeof SavedFunctions>, "disabled" | "linked"> = {},
) {
  return (
    <SavedFunctions
      authUserId="demo"
      event={record}
      client={client}
      recheck={vi.fn()}
      onChanged={refresh}
      {...booking}
    />
  );
}

const success = (revision: number) => ({ ok: true, json: async () => ({ revision }) });
const submitEdit = () =>
  act(async () => {
    click("Save changes");
  });
async function deleteSangeet() {
  edit();
  click("Delete");
  await act(async () => {
    confirm();
  });
}

it("keeps an older time when confirming Not decided and saving another edit", async () => {
  const fetch = vi.fn().mockResolvedValue(success(7));
  vi.stubGlobal("fetch", fetch);
  const legacy = overnightEvent();
  Object.assign(legacy.functions[0], { event_date: null, start_time: "18:15:00", end_time: null });
  render(saved(legacy));
  edit();
  click("Date");
  picker().getByRole("radio", { name: "Not decided", checked: true });
  applyDate();
  expect(screen.queryByLabelText("Start time (IST)")).toBeNull();
  change("Guests", "125");
  await submitEdit();
  expect(JSON.parse(fetch.mock.calls[0][1].body).value).toMatchObject({
    event_date: null, event_month: null, start_time: "18:15", end_time: null, guest_count: 125,
  });
});

it("keeps a staged day across staff and Booking checks, discarding it when a real link arrives", () => {
  const view = (visible: boolean, disabled = false, linked: string[] = []) => (
    <ModalVisibility.Provider value={visible}>{saved(event, vi.fn(), { disabled, linked })}</ModalVisibility.Provider>
  );
  const { rerender } = render(view(true));
  edit();
  click("Date");
  click(/, 18 February 2027$/);
  click("Next month");
  expect(picker().getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
  click("Previous month");
  rerender(view(false));
  expect(document.querySelector("dialog[open]")).toBeNull();
  rerender(view(true, true));
  expect(picker().getByRole("button", { name: "Done" })).toHaveProperty("disabled", true);
  picker().getByRole("button", { name: /, 18 February 2027$/, pressed: true });
  rerender(view(true));
  expect(picker().getByRole("button", { name: "Done" })).toHaveProperty("disabled", false);
  picker().getByRole("button", { name: /, 18 February 2027$/, pressed: true });
  rerender(view(true, false, [sangeet.key]));
  expect(screen.queryByRole("dialog", { name: "Function date" })).toBeNull();
  expect(screen.getByLabelText("Date").textContent).toContain("13 Feb 2027");
  expect(screen.getByLabelText("Date").matches(":disabled")).toBe(true);
});

it("keeps linked schedule fields locked on a fully confirmed event while saving the other details", async () => {
  const fetch = vi.fn().mockResolvedValue(success(7));
  vi.stubGlobal("fetch", fetch);
  const record = { ...overnightEvent(), stage: "confirmed", fully_confirmed: true };
  render(saved(record, vi.fn(), { linked: [sangeet.key] }));
  expect(screen.queryByRole("button", { name: "Add function" })).toBeNull();
  edit();
  expect(screen.getByText(/linked to Booking/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  for (const label of ["Function", "Date", "Start time (IST)", "End time (IST)"]) {
    expect(screen.getByLabelText(label).matches(":disabled")).toBe(true);
  }
  for (const venue of screen.getAllByRole("checkbox")) expect(venue.matches(":disabled")).toBe(true);
  change("Guests", "125");
  expect(screen.queryByLabelText(/Schedule notes/)).toBeNull();
  click("Clear DJ answer");
  fireEvent.click(within(screen.getByRole("group", { name: "Overnight stay" })).getByRole("radio", { name: "No" }));
  await submitEdit();
  expect(parseFunctionChange(JSON.parse(fetch.mock.calls[0][1].body))).toMatchObject({
    action: "edit",
    functionId: sangeet.key,
    value: {
      name: sangeet.name,
      event_date: sangeet.event_date,
      start_time: sangeet.start_time,
      end_time: sangeet.end_time,
      guest_count: 125,
      notes: sangeet.notes,
      choices: { venues: ["Meadow Lane"], dj: null, stay_requested: "no" },
    },
  });
});

it("cancels an open deletion on refresh and keeps only permitted draft edits after linking", async () => {
  const fetch = vi.fn().mockResolvedValue(success(7));
  vi.stubGlobal("fetch", fetch);
  const { rerender } = render(saved());
  edit();
  change("Guests", "142");
  change("Function", "Dinner");
  click("Date");
  click(/, 18 February 2027/);
  applyDate();
  fireEvent.click(screen.getByLabelText("Annex"));
  click("Delete");
  rerender(saved(event, vi.fn(), { disabled: true }));
  expect(screen.queryByRole("dialog", { name: "Delete Sangeet?" })).toBeNull();
  expect(screen.getByRole("button", { name: "Delete" }).matches(":disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Save changes" }).matches(":disabled")).toBe(true);
  await act(async () => {
    fireEvent.submit(screen.getByLabelText("Guests").closest("form")!);
  });
  expect(fetch).not.toHaveBeenCalled();
  rerender(saved(event, vi.fn(), { linked: [sangeet.key] }));
  expect(screen.getByDisplayValue("142")).toBeTruthy();
  expect(screen.getByDisplayValue("Sangeet").matches(":disabled")).toBe(true);
  expect(screen.getByRole("checkbox", { name: "Annex", checked: false })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  await submitEdit();
  expect(JSON.parse(fetch.mock.calls[0][1].body).value).toMatchObject({
    name: sangeet.name,
    event_date: sangeet.event_date,
    guest_count: 142,
    choices: { venues: ["Meadow Lane"] },
  });
});

it("prevents submitting an open Add after full confirmation and still allows Back", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const { rerender } = render(saved());
  click("Add function");
  change("Function", "Dinner");
  rerender(saved({ ...event, stage: "confirmed", fully_confirmed: true, revision: 7 }));
  expect(screen.getByText(/All functions are confirmed/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add function" }).matches(":disabled")).toBe(true);
  await act(async () => {
    fireEvent.submit(screen.getByLabelText("Function").closest("form")!);
  });
  expect(fetch).not.toHaveBeenCalled();
  click("Back");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Add function" })).toBeNull();
});

it("allows deleting and restoring the last unlinked function after its link retires", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(success(7)).mockResolvedValueOnce(success(8));
  vi.stubGlobal("fetch", fetch);
  const booking = { linked: [wedding.key, haldi.key] };
  const { rerender } = render(saved(event, vi.fn(), { linked: [...booking.linked, sangeet.key] }));
  edit();
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  rerender(saved(event, vi.fn(), booking));
  expect(screen.getByLabelText("Date").matches(":disabled")).toBe(false);
  click("Delete");
  await act(async () => {
    confirm();
  });
  const remaining = event.functions.filter((row) => row.id !== sangeet.key);
  rerender(saved({ ...event, revision: 7, functions: remaining }, vi.fn(), booking));
  await act(async () => {
    click("Undo");
  });
  expect(fetch.mock.calls.map(([, request]) => JSON.parse(request.body))).toEqual([
    { action: "delete", eventId: event.id, revision: 6, functionId: sangeet.key },
    { action: "restore", eventId: event.id, revision: 7, functionId: sangeet.key },
  ]);
});

it("closes a normalized no-op without posting or refreshing", async () => {
  const refresh = vi.fn();
  vi.stubGlobal("fetch", vi.fn());
  render(saved(event, refresh));
  edit();
  change("Function", "  Sangeet ");
  change("Guests", " 0100 ");
  await submitEdit();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it.each(["Yes", "No", "Unsure", "Clear"])("saves overnight %s in the same editor by keyboard", async (answer) => {
  const user = userEvent.setup();
  const fetch = vi.fn().mockResolvedValue(success(7));
  vi.stubGlobal("fetch", fetch);
  render(saved(event));
  edit();
  const group = within(screen.getByRole("group", { name: "Overnight stay" }));
  await user.click(group.getByRole("radio", { name: answer === "Clear" ? "Yes" : answer }));
  if (answer === "Clear") click("Clear Overnight stay answer");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(screen.queryByText(/stay details/i)).toBeNull();
  change("Guests", "126");
  screen.getByRole("button", { name: "Save changes" }).focus();
  await user.keyboard("{Enter}");
  expect(fetch).toHaveBeenCalledOnce();
  const value = JSON.parse(fetch.mock.calls[0][1].body).value;
  expect(value).toMatchObject({ guest_count: 126,
    choices: { stay_requested: answer === "Clear" ? null : answer.toLowerCase() } });
  expect(value).not.toHaveProperty("stays");
});

it("keeps both fieldsets editable after a non-JSON 413 and retries the corrected draft", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response("Payload Too Large", { status: 413 }))
    .mockResolvedValueOnce(success(7));
  vi.stubGlobal("fetch", fetch);
  const refresh = vi.fn();
  render(saved(overnightEvent(), refresh));
  edit();
  change("Guests", "130");
  click("Clear DJ answer");
  await submitEdit();
  expect(screen.getByRole("alert").textContent).toContain("too large");
  expect(screen.queryByText("Reload event")).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("130").matches(":enabled")).toBe(true);
  const dj = within(screen.getByRole("group", { name: "DJ" }));
  expect(dj.getByRole("radio", { name: "No" }).matches(":enabled")).toBe(true);
  fireEvent.click(dj.getByRole("radio", { name: "No" }));
  await submitEdit();
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    revision: 6,
    value: { guest_count: 130, notes: sangeet.notes, choices: { dj: "no", stay_requested: "yes" } },
  });
  expect(refresh).toHaveBeenCalledOnce();
});

it("clears one saved answer to Not asked by keyboard and preserves the rest of the edit", async () => {
  const user = userEvent.setup();
  const fetch = vi.fn().mockResolvedValue(success(7));
  vi.stubGlobal("fetch", fetch);
  render(saved());
  edit();
  change("Guests", "103");
  const dj = within(screen.getByRole("group", { name: "DJ" }));
  const yes = dj.getByRole("radio", { name: "Yes", checked: true });
  yes.focus();
  await user.tab();
  expect(document.activeElement).toBe(dj.getByRole("button", { name: "Clear DJ answer" }));
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(yes);
  expect(dj.queryByRole("button")).toBeNull();
  expect(dj.queryByRole("radio", { checked: true })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  await submitEdit();
  expect(parseFunctionChange(JSON.parse(fetch.mock.calls[0][1].body))).toMatchObject({
    action: "edit",
    functionId: sangeet.key,
    value: {
      guest_count: 103,
      notes: sangeet.notes,
      choices: { ...sangeet.choices, dj: null },
    },
  });
});

it("posts complete replacements including clears, and adds without a client-generated ID", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(success(7)).mockResolvedValueOnce(success(8));
  vi.stubGlobal("fetch", fetch);
  const { rerender } = render(saved());
  edit();
  change("Guests", "");
  click("Date");
  mode("Not decided");
  applyDate();
  await submitEdit();
  const cleared = { guest_count: null, event_date: null, event_month: null, start_time: null, end_time: null, notes: null };
  expect(parseFunctionChange(JSON.parse(fetch.mock.calls[0][1].body))).toEqual({
    action: "edit",
    revision: 6,
    eventId: event.id,
    functionId: sangeet.key,
    value: { name: "Sangeet", ...cleared, notes: sangeet.notes, choices: sangeet.choices },
  });
  rerender(saved({ ...event, revision: 7 }));
  click("Add function");
  change("Function", "  Dinner ");
  change("Guests", "0");
  await act(async () => {
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add function" }));
  });
  expect(parseFunctionChange(JSON.parse(fetch.mock.calls[1][1].body))).toEqual({
    action: "add",
    revision: 7,
    eventId: event.id,
    value: { ...cleared, event_date: haldi.event_date, name: "Dinner", guest_count: 0, choices: functionDraft().choices },
  });
});

it("ends confirmation when another staff member removes the other function", () => {
  const { rerender } = render(saved({ ...event, functions: event.functions.slice(0, 2) }));
  edit();
  change("Guests", "99");
  click("Delete");
  rerender(saved({ ...event, revision: 7, functions: [event.functions[1]] }));
  expect(screen.queryByRole("dialog", { name: "Delete Sangeet?" })).toBeNull();
  expect(screen.getByDisplayValue("99")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Save changes" }).hasAttribute("disabled")).toBe(false);
  rerender(saved({ ...event, revision: 8 }));
  expect(screen.queryByRole("dialog", { name: "Delete Sangeet?" })).toBeNull();
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("requires a read after a delete conflict and keeps the draft if that read fails", async () => {
  const refresh = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 409 }));
  render(saved(event, refresh));
  edit();
  change("Guests", "99");
  click("Delete");
  await act(async () => {
    confirm();
  });
  expect(screen.queryByText("Cancel")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("event changed");
  await act(async () => {
    click("Reload event");
  });
  expect(screen.getByDisplayValue("99")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Couldn’t reload");
  await act(async () => {
    click("Reload event");
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledOnce();
});

it("bounds a stalled POST, retains the draft and requires a read before another write", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockReturnValue(new Promise(() => {}));
  vi.stubGlobal("fetch", fetch);
  const refresh = vi.fn();
  render(saved(event, refresh));
  edit();
  change("Guests", "99");
  await submitEdit();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000);
  });
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("Couldn’t confirm");
  expect(document.activeElement).toBe(screen.getByRole("alert"));
  expect(within(screen.getByRole("alert")).getByRole("button", { name: "Reload event" })).toBeTruthy();
  expect(screen.getByDisplayValue("99")).toBeTruthy();
  click("Back");
  expect(screen.getByRole("button", { name: "Add function" }).hasAttribute("disabled")).toBe(true);
  await act(async () => {
    click("Reload event");
  });
  expect(refresh).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
});

it("bounds a stalled refresh separately from the write and retries only the read", async () => {
  vi.useFakeTimers();
  const refresh = vi
    .fn()
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValue(undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(success(7)), 15_000))),
  );
  render(saved(event, refresh));
  edit();
  change("Guests", "99");
  await submitEdit();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(34_999);
  });
  expect(screen.getByRole("button", { name: "Save changes" }).getAttribute("aria-busy")).toBe("true");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("Saved. Reload");
  await act(async () => {
    click("Reload event");
  });
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledOnce();
});

it.each([false, true])("expires saved Undo at five seconds and respects moved focus (%s)", async (move) => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(success(7)));
  render(saved());
  await deleteSangeet();
  const undo = screen.getByRole("button", { name: "Undo" });
  expect(document.activeElement).toBe(undo);
  const add = screen.getByRole("button", { name: "Add function" });
  if (move) add.focus();
  act(() => vi.advanceTimersByTime(4999));
  expect(undo.isConnected).toBe(true);
  act(() => vi.advanceTimersByTime(1));
  expect(undo.isConnected).toBe(false);
  expect(document.activeElement).toBe(move ? add : screen.getByRole("button", { name: /Edit Haldi/ }));
  expect(fetch).toHaveBeenCalledOnce();
});

it("does not claim a restore after a stale Undo or retry the old revision", async () => {
  const refresh = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(success(7)).mockResolvedValueOnce({ status: 409 }));
  const { rerender } = render(saved(event, refresh));
  await deleteSangeet();
  rerender(
    saved(
      { ...event, revision: 7, functions: event.functions.filter((row) => row.id !== sangeet.key) },
      refresh,
    ),
  );
  await act(async () => {
    click("Undo");
  });
  expect(screen.getByRole("alert").textContent).toContain("Couldn’t undo");
  expect(screen.queryByText("Undo")).toBeNull();
  expect(screen.queryByText("Sangeet")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Reload event" }));
  await act(async () => {
    click("Reload event");
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each(["timeout", "staff change"])(
  "never posts after a late session lookup following %s",
  async (reason) => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn());
    let resume!: () => void;
    const delayed = {
      auth: {
        getSession: async () => {
          await new Promise<void>((resolve) => {
            resume = resolve;
          });
          return client.auth.getSession();
        },
      },
    } as unknown as SupabaseClient;
    const view = (user: string) => (
      <SavedFunctions
        authUserId={user}
        event={event}
        client={delayed}
        recheck={vi.fn()}
        onChanged={vi.fn()}
      />
    );
    const { rerender } = render(view("demo"));
    edit();
    change("Guests", "99");
    await submitEdit();
    if (reason === "timeout") {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(screen.getByRole("alert").textContent).toContain("Couldn’t confirm");
    } else {
      rerender(view("other"));
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    await act(async () => {
      resume();
    });
    expect(fetch).not.toHaveBeenCalled();
  },
);

it("cancels unsaved choices and keeps sibling functions through Done and Undo", async () => {
  const changed = vi.fn();
  render(<Draft onChange={changed} />);
  edit();
  fireEvent.click(screen.getByLabelText("Annex"));
  await act(async () => {
    click("Done");
  });
  const updated = changed.mock.lastCall?.[0][1];
  expect(changed).toHaveBeenCalledWith([
    wedding,
    {
      ...sangeet,
      choices: { ...sangeet.choices, venues: ["Annex", "Meadow Lane"] },
    },
    haldi,
  ]);
  edit();
  fireEvent.click(screen.getByLabelText("Annex"));
  click("Back");
  expect(cards()[1]).toContain("Annex, Meadow Lane");
  edit();
  fireEvent.click(within(screen.getByRole("group", { name: "DJ" })).getByRole("radio", { name: "Unsure" }));
  await act(async () => {
    click("Done");
  });
  const expected = [wedding, { ...updated, choices: { ...updated.choices, dj: "unsure" } }, haldi];
  expect(changed.mock.lastCall?.[0]).toEqual(expected);
  edit();
  click("Delete");
  await act(async () => {
    confirm();
  });
  await act(async () => {
    click("Undo");
  });
  expect(changed.mock.lastCall?.[0]).toEqual(expected);
});

it("returns overnight edits to the original function before committing the review", async () => {
  const changed = vi.fn();
  render(<Draft onChange={changed} />);
  const answer = (name: string) => fireEvent.click(
    within(screen.getByRole("group", { name: "Overnight stay" })).getByRole("radio", { name }),
  );
  edit();
  answer("Yes");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(changed).not.toHaveBeenCalled();
  click("Back");
  edit();
  expect(within(screen.getByRole("group", { name: "Overnight stay" })).queryByRole("radio", { checked: true })).toBeNull();
  answer("Unsure");
  answer("Yes");
  await act(async () => { click("Done"); });
  const rows = changed.mock.lastCall?.[0];
  expect(rows[0]).toEqual(wedding);
  expect(rows[1]).toMatchObject({ key: sangeet.key, choices: { stay_requested: "yes" } });
  expect(rows[2]).toEqual(haldi);
  expect(cards().find((text) => text?.includes("Sangeet"))).toMatch(/overnight stay/i);
});

it("reports an explicit rejection separately from an uncertain save", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 400 })));
  render(saved(overnightEvent(), vi.fn()));
  edit();
  change("Guests", "130");
  await submitEdit();
  expect(screen.getByRole("alert").textContent).toContain("Change rejected");
  expect(screen.queryByText("Reload event")).toBeNull();
  expect(screen.getByDisplayValue("130").matches(":enabled")).toBe(true);
});

it("warns before deletion closes work for the remaining confirmed functions and never offers a false Undo", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(success(7));
  vi.stubGlobal("fetch", fetch);
  render(saved({ ...event, stage: "confirmed", confirmed_count: 2 }, vi.fn(), { linked: [wedding.key, haldi.key] }));
  edit();
  click("Delete");
  screen.getByText(/closes open follow-ups and planned visits/);
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => { confirm(); });
  expect(fetch).toHaveBeenCalledOnce();
  expect(screen.queryByText("Undo")).toBeNull();
});
