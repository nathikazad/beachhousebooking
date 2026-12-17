// @vitest-environment jsdom
import React, { useState } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseFunctionChange } from "../../../utils/lib/crm/contracts";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { stayDraft } from "../../../utils/lib/crm/stays";
import {
  functionDraft,
  functionSummary,
  orderFunctions,
  functionPeriod,
} from "../../../utils/lib/crm/functions";
import { stubDialog } from "../ui/stubDialog";
import { dismissFunctionDialog, DraftFunctions, SavedFunctions, type FunctionItem } from "./index";

const wedding = { ...functionDraft(), name: "Wedding", guest_count: "120", event_date: "2027-02-14" };
const sangeet: FunctionItem = {
  ...functionDraft(),
  name: "Sangeet",
  guest_count: "100",
  notes: "Family arrives at 5 pm",
  event_date: "2027-02-13",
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
  expect(cards()[1]).toContain("6 pm – 10 pm IST");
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

function overnightEvent(...properties: string[]): EventRecord {
  const row = event.functions[1];
  return {
    ...event,
    functions: [
      {
        ...row,
        choices: { ...sangeet.choices, function_id: row.id, stay_requested: "yes" },
        stays: properties.map((property, position) => ({
          function_id: row.id,
          position,
          property,
          guest_count: null,
          arrival_date: null,
          arrival_time: null,
          departure_date: null,
          departure_time: null,
          notes: null,
        })),
      },
    ],
  };
}

it("keeps saved stay keys tied to the function and position and gives new rows distinct keys", () => {
  const row = overnightEvent("Annex", "Annex").functions[0];
  const keys = functionDraft(row).stays!.map((stay) => stay.key);
  const reversed = functionDraft({ ...row, stays: [...row.stays].reverse() });
  expect(reversed.stays!.map((stay) => stay.key)).toEqual([keys[1], keys[0]]);
  const other = functionDraft({ ...row, id: wedding.key }).stays![0];
  expect(new Set([...keys, other.key, stayDraft().key, stayDraft().key]).size).toBe(5);
});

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
  expect(screen.getByLabelText("Service notes · Optional").matches(":disabled")).toBe(true);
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

it("keeps linked schedule fields locked on a converted event while saving the other details", async () => {
  const fetch = vi.fn().mockResolvedValue(success(7));
  vi.stubGlobal("fetch", fetch);
  const record = { ...overnightEvent("Annex"), stage: "converted" };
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
  change("Schedule notes · Optional", "Terrace entrance");
  click("Clear DJ answer");
  change("Service notes · Optional", "Check sound");
  click("Edit stay details");
  change("Property", "Glass House");
  click("Done");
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
      notes: "Terrace entrance",
      choices: { venues: ["Meadow Lane"], dj: null, service_notes: "Check sound", stay_requested: "yes" },
      stays: [{ property: "Glass House" }],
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
  change("Date", "2027-02-18");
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

it("prevents submitting an open Add after conversion and still allows Back", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const { rerender } = render(saved());
  click("Add function");
  change("Function", "Dinner");
  rerender(saved({ ...event, stage: "converted", revision: 7 }));
  expect(screen.getByText(/Reopen this event/)).toBeTruthy();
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
  change("Schedule notes · Optional", "  " + sangeet.notes + " ");
  await submitEdit();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it("closes without posting when Done leaves an unscheduled stay blank", async () => {
  const refresh = vi.fn();
  vi.stubGlobal("fetch", vi.fn());
  render(saved(overnightEvent(), refresh));
  edit();
  click("Add stay details");
  click("Done");
  await submitEdit();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it("ignores a second tap after Done, then saves an explicit clear after 400 ms", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockResolvedValue(success(7));
  vi.stubGlobal("fetch", fetch);
  render(saved(overnightEvent("Annex")));
  edit();
  click("Edit stay details");
  change("Property", "");
  fireEvent.click(screen.getByRole("button", { name: "Done" }), { detail: 1 });
  const save = screen.getByRole("button", { name: "Save changes" });
  await act(async () => {
    vi.advanceTimersByTime(399);
    fireEvent.click(save, { detail: 1 });
  });
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => {
    vi.advanceTimersByTime(1);
    fireEvent.click(save, { detail: 1 });
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(JSON.parse(fetch.mock.calls[0][1].body).value.stays).toEqual([]);
});

it.each(["No", "Unsure"])("returns focus to %s and accepts an immediate keyboard save", async (answer) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const user = userEvent.setup();
  const fetch = vi.fn().mockResolvedValue(success(7));
  vi.stubGlobal("fetch", fetch);
  render(saved(overnightEvent("Annex")));
  edit();
  await user.click(screen.getByRole("button", { name: "Edit stay details" }));
  const stay = within(screen.getByRole("dialog", { name: "Overnight stay" }));
  await user.click(stay.getByRole("radio", { name: answer }));
  await user.click(stay.getByRole("button", { name: "Done" }));
  const group = within(screen.getByRole("group", { name: "Overnight stay" }));
  expect(document.activeElement).toBe(group.getByRole("radio", { name: answer, checked: true }));
  screen.getByRole("button", { name: "Save changes" }).focus();
  await user.keyboard("{Enter}");
  expect(fetch).toHaveBeenCalledOnce();
  expect(JSON.parse(fetch.mock.calls[0][1].body).value).toMatchObject({
    choices: { stay_requested: answer.toLowerCase() },
    stays: [{ property: "Annex" }],
  });
});

it.each([
  { properties: [], exit: "Back", height: 360 },
  { properties: ["Annex", "Glass House"], exit: "Escape", height: 390 },
  { properties: ["Annex"], exit: "Back", height: 710 },
  { properties: [], exit: "Escape", height: 844 },
])("returns to a visible stay button after $exit at height $height", async ({ properties, exit, height }) => {
  render(saved(overnightEvent(...properties)));
  edit();
  const editor = screen.getByRole("dialog", { name: "Edit function" });
  const parent = editor.firstElementChild!;
  const footer = screen.getByRole("button", { name: "Save changes" }).parentElement!;
  const trigger = screen.getByRole("button", { name: /stay details/ });
  let viewport = 844;
  parent.scrollTop = 200;
  parent.getBoundingClientRect = () => new DOMRect(0, 0, 390, viewport);
  footer.getBoundingClientRect = () => new DOMRect(0, viewport - 86, 390, 86);
  trigger.getBoundingClientRect = () => new DOMRect(20, 833 - parent.scrollTop, 350, 46);
  expect(trigger.getBoundingClientRect().bottom).toBeLessThan(footer.getBoundingClientRect().top);

  // A pointer activation need not give the opener focus.
  if (exit === "Back") fireEvent.click(trigger);
  else await userEvent.setup().click(trigger);
  const stay = screen.getByRole("dialog", { name: "Overnight stay" });
  expect(document.activeElement).toBe(within(stay).getByRole("heading", { name: "Overnight stay" }));
  viewport = height;
  if (exit === "Back") fireEvent.click(within(stay).getByRole("button", { name: "Back" }));
  else fireEvent(stay, new Event("cancel", { cancelable: true }));

  expect(document.activeElement).toBe(trigger);
  expect(trigger.getBoundingClientRect().bottom).toBeLessThan(footer.getBoundingClientRect().top);
  expect(trigger.getBoundingClientRect().top).toBeGreaterThan(0);
  expect(editor.scrollTop).toBe(0);
  if (height === 844) expect(parent.scrollTop).toBe(200);
});

it.each([
  { exit: "Back", initialTop: -20 },
  { exit: "No", initialTop: -20 },
  { exit: "Unsure", initialTop: 20 },
])("reveals the stay focus outline below the safe area after $exit", ({ exit, initialTop }) => {
  render(saved(overnightEvent("Annex")));
  edit();
  const editor = screen.getByRole("dialog", { name: "Edit function" });
  const parent = editor.querySelector<HTMLElement>(":scope > div")!;
  const footer = screen.getByRole("button", { name: "Save changes" }).parentElement!;
  const trigger = screen.getByRole("button", { name: "Edit stay details" });
  const group = within(screen.getByRole("group", { name: "Overnight stay" }));
  const target = exit === "Back" ? trigger : group.getByRole("radio", { name: exit });
  const field = exit === "Back" ? trigger : target.closest("label")!;
  fireEvent.click(trigger);
  const stay = within(screen.getByRole("dialog", { name: "Overnight stay" }));
  if (exit !== "Back") fireEvent.click(stay.getByRole("radio", { name: exit }));

  // Model the covered screen after reflow, including the resolved safe-area padding.
  parent.style.paddingTop = "44px";
  parent.scrollTop = 200;
  parent.getBoundingClientRect = () => new DOMRect(0, 0, 390, 360);
  footer.getBoundingClientRect = () => new DOMRect(0, 274, 390, 86);
  const position = parent.scrollTop + initialTop;
  field.getBoundingClientRect = () => new DOMRect(20, position - parent.scrollTop, 100, 46);
  fireEvent.click(stay.getByRole("button", { name: exit === "Back" ? "Back" : "Done" }));

  expect(document.activeElement).toBe(target);
  expect(field.getBoundingClientRect().top).toBe(48);
  expect(field.getBoundingClientRect().bottom).toBeLessThan(footer.getBoundingClientRect().top);
  expect(editor.scrollTop).toBe(0);
});

it("cancels only the nested stay and returns focus to its trigger", async () => {
  render(saved(overnightEvent("Annex")));
  edit();
  const trigger = screen.getByRole("button", { name: "Edit stay details" });
  await userEvent.setup().click(trigger);
  change("Property", "Discard");
  act(() => { dismissFunctionDialog(); });
  expect(document.activeElement).toBe(trigger);
  expect(screen.getByRole("dialog", { name: "Edit function" })).toBeTruthy();
  click("Edit stay details");
  expect(screen.getByDisplayValue("Annex")).toBeTruthy();
});

it("keeps both fieldsets editable after a non-JSON 413 and retries the corrected draft", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response("Payload Too Large", { status: 413 }))
    .mockResolvedValueOnce(success(7));
  vi.stubGlobal("fetch", fetch);
  const refresh = vi.fn();
  render(saved(overnightEvent("Annex"), refresh));
  edit();
  change("Guests", "130");
  change("Service notes · Optional", "Long notes");
  await submitEdit();
  expect(screen.getByRole("alert").textContent).toContain("too large");
  expect(screen.queryByText("Reload event")).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("130").matches(":enabled")).toBe(true);
  expect(screen.getByDisplayValue("Long notes").matches(":enabled")).toBe(true);
  click("Edit stay details");
  change("Property", "Blue House");
  click("Done");
  change("Service notes · Optional", "Short");
  await submitEdit();
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    revision: 6,
    value: { guest_count: 130, choices: { service_notes: "Short" }, stays: [{ property: "Blue House" }] },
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
  change("Service notes · Optional", "Sound check");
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
      choices: { ...sangeet.choices, dj: null, service_notes: "Sound check" },
    },
  });
});

it("posts complete replacements including clears, and adds without a client-generated ID", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(success(7)).mockResolvedValueOnce(success(8));
  vi.stubGlobal("fetch", fetch);
  const { rerender } = render(saved());
  edit();
  for (const field of ["Guests", "Date", "Start time (IST)", "End time (IST)", "Schedule notes · Optional"]) {
    change(field, "");
  }
  await submitEdit();
  const cleared = { guest_count: null, event_date: null, start_time: null, end_time: null, notes: null };
  expect(parseFunctionChange(JSON.parse(fetch.mock.calls[0][1].body))).toEqual({
    action: "edit",
    revision: 6,
    eventId: event.id,
    functionId: sangeet.key,
    value: { name: "Sangeet", ...cleared, choices: sangeet.choices },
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
    value: { ...cleared, name: "Dinner", guest_count: 0, choices: functionDraft().choices },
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

it("cancels unsaved choices and keeps notes and sibling functions through Done and Undo", async () => {
  const changed = vi.fn();
  render(<Draft onChange={changed} />);
  edit();
  fireEvent.click(screen.getByLabelText("Annex"));
  change("Service notes · Optional", "Sound check");
  await act(async () => {
    click("Done");
  });
  const updated = changed.mock.lastCall?.[0][1];
  expect(changed).toHaveBeenCalledWith([
    wedding,
    {
      ...sangeet,
      choices: { ...sangeet.choices, venues: ["Annex", "Meadow Lane"], service_notes: "Sound check" },
    },
    haldi,
  ]);
  expect(cards()[1]).toContain("Sound check");
  edit();
  fireEvent.click(screen.getByLabelText("Annex"));
  change("Service notes · Optional", "Discard");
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
  const stay = () => within(screen.getByRole("dialog", { name: "Overnight stay" }));
  edit();
  answer("Yes");
  click("Add stay details");
  change("Property", "Glass House");
  change("How many people?", "15");
  fireEvent.click(stay().getByRole("button", { name: "Done" }));
  expect((screen.getByLabelText("Function") as HTMLInputElement).value).toBe("Sangeet");
  expect(changed).not.toHaveBeenCalled();
  click("Back");
  expect(screen.queryByText("Glass House · 15 guests")).toBeNull();
  edit();
  answer("Yes");
  click("Add stay details");
  change("Property", "Blue House");
  change("How many people?", "8");
  fireEvent.click(stay().getByRole("button", { name: "Done" }));
  answer("Unsure");
  expect(screen.queryByText("Blue House · 8 guests")).toBeNull();
  answer("Yes");
  await act(async () => { click("Done"); });
  const rows = changed.mock.lastCall?.[0];
  expect(rows[0]).toEqual(wedding);
  expect(rows[1]).toMatchObject({ key: sangeet.key, stays: [{ property: "Blue House", guest_count: "8" }] });
  expect(rows[2]).toEqual(haldi);
  expect(screen.getByText("Blue House · 8 guests").closest("ol > li")?.textContent).toContain("Sangeet");
});

it("reports an explicit rejection separately from an uncertain save", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 400 })));
  render(saved(overnightEvent("Annex"), vi.fn()));
  edit();
  change("Guests", "130");
  await submitEdit();
  expect(screen.getByRole("alert").textContent).toContain("Change rejected");
  expect(screen.queryByText("Reload event")).toBeNull();
  expect(screen.getByDisplayValue("130").matches(":enabled")).toBe(true);
});
