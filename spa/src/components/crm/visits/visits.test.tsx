// @vitest-environment jsdom
import React from "react";
import { parseAppointment, readAppointments } from "../../../utils/lib/crm/appointments";
vi.mock("../../../utils/lib/crm/appointments", async (original) => ({
  ...(await original<typeof import("../../../utils/lib/crm/appointments")>()),
  readAppointments: vi.fn(async () => []),
}));
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { changedVisitRevision, readVisits, type Visit } from "../../../utils/lib/crm/visits";
import { stubDialog } from "../ui/stubDialog";
import { SiteVisits, useVisitHistory } from ".";
vi.mock("../../../utils/lib/crm/reads", () => ({ assertCurrentStaff: async () => {} }));
function RecordView({
  event,
  onChanged,
}: {
  event: { id: string; revision: number; stage: string };
  onChanged: (committed?: boolean) => void;
}) {
  const [writes, setWrites] = React.useState(0);
  const record = { fully_confirmed: false, ...event, revision: event.revision + writes };
  const history = useVisitHistory(record);
  return (
    <SiteVisits
      event={record}
      history={history}
      onChanged={(committed) => {
        if (committed) setWrites((n) => n + 1);
        onChanged(committed);
      }}
    />
  );
}

const { recheck, session } = vi.hoisted(() => ({
  recheck: vi.fn(async () => true),
  session: { user: { id: "original" }, access_token: "fixture" },
}));
vi.mock("../session", () => ({
  useCrmSession: () => ({
    client: mockClient,
    staff: { id: "rep", auth_user_id: "original" },
    listVersion: 0,
    recheck,
  }),
}));
const mockClient = { auth: { getSession: async () => ({ data: { session } }) } };
vi.mock("../../../utils/lib/crm/visits", async (original) => ({
  ...(await original<typeof import("../../../utils/lib/crm/visits")>()),
  readVisits: vi.fn(),
  changedVisitRevision: vi.fn(async () => null),
}));

afterEach(() => {
  cleanup();
  vi.mocked(readAppointments).mockReset().mockResolvedValue([]);
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  session.user.id = "original";
});
const event = { id: crypto.randomUUID(), revision: 1, stage: "new_inquiry" };
async function setup(logged: Visit[] = []) {
  stubDialog();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-17T18:35:00Z"));
  const user = userEvent.setup();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const onChanged = vi.fn();
  vi.mocked(readVisits).mockResolvedValue(logged);
  const view = render(<RecordView event={event} onChanged={onChanged} />);
  await screen.findByText(logged.length ? `Site visits · ${logged.length} completed` : "No completed visits yet.");
  const open = async () => {
    await user.click(screen.getByRole("button", { name: "Log a visit" }));
    return within(screen.getByRole("dialog"));
  };
  return { fetch, onChanged, user, open, view };
}

it("defaults to India now, blocks a later minute, and discards cancelled fields", async () => {
  const { user, open, fetch, onChanged } = await setup();
  const form = await open();
  expect(form.getByDisplayValue("2026-12-18")).toBeTruthy();
  expect(form.getByDisplayValue("00:05")).toBeTruthy();
  expect(form.queryByRole("textbox")).toBeNull();
  fireEvent.change(form.getByLabelText("Visit time"), { target: { value: "00:06" } });
  await user.click(form.getByText("Log a visit", { selector: "button" }));
  expect(form.getByRole("alert").textContent).toContain("Schedule a visit");
  await user.click(form.getByLabelText("Close"));
  expect(fetch).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
  const reopened = await open();
  expect(reopened.getByDisplayValue("2026-12-18")).toBeTruthy();
  expect(reopened.getByDisplayValue("00:05")).toBeTruthy();
});

it("logs or completes a visit with only its time, never a note", async () => {
  vi.mocked(readAppointments).mockResolvedValue([planned]);
  const { user, open, fetch, onChanged } = await setup();
  const log = await open();
  expect(log.queryByRole("textbox")).toBeNull();
  expect(log.queryByText(/Notes/)).toBeNull();
  fireEvent.change(log.getByLabelText("Visit date"), { target: { value: "2026-12-10" } });
  fetch.mockResolvedValueOnce(Response.json({ visit_id: crypto.randomUUID() }));
  await user.click(log.getByRole("button", { name: "Log a visit" }));
  await screen.findByText("Visit logged");
  expect(fetch.mock.calls[0][0]).toBe("/api/crm/visits");
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    request_id: expect.any(String),
    event_id: event.id,
    visited_at: "2026-12-10T00:05:00+05:30",
    note: null,
  });
  await user.click(screen.getByRole("button", { name: "Mark complete" }));
  const complete = within(screen.getByRole("dialog"));
  expect(complete.queryByRole("textbox")).toBeNull();
  expect(complete.queryByText(planned.note)).toBeNull();
  fetch.mockResolvedValueOnce(Response.json({ appointment_id: planned.id }));
  await user.click(complete.getByRole("button", { name: "Mark complete" }));
  expect(parseAppointment(JSON.parse(fetch.mock.calls[1][1].body))).toEqual({
    operation: "complete",
    event_id: event.id,
    request_id: expect.any(String),
    appointment_id: planned.id,
    version: planned.version,
    visited_at: "2026-12-18T00:05:00+05:30",
    note: null,
  });
  expect(onChanged).toHaveBeenCalledTimes(2);
});

it("holds pending, retries a lost reply unchanged and lets an identical return visit through", async () => {
  const { user, open, fetch, onChanged } = await setup();
  const form = await open();
  fireEvent.change(form.getByLabelText("Visit date"), { target: { value: "2026-12-10" } });
  let fail!: () => void;
  fetch.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        fail = () => reject(Error());
      }),
  );
  await user.dblClick(form.getByRole("button", { name: "Log a visit" }));
  expect(fetch).toHaveBeenCalledOnce();
  await user.click(form.getByLabelText("Close"));
  expect(screen.getByRole("dialog")).toBeTruthy();
  fail();
  await form.findByRole("alert");
  expect((form.getByLabelText("Visit date") as HTMLInputElement).disabled).toBe(true);
  const first: Visit = {
    number: 1,
    recorded_by: "rep",
    request_id: crypto.randomUUID(),
    id: crypto.randomUUID(),
    visited_at: "2026-12-10T00:05:00+05:30",
    recorded_at: "2026-12-17T18:35Z",
    recorder: { display_name: "Thejas" },
    note: null,
  };
  vi.mocked(readVisits).mockResolvedValue([first]);
  fetch.mockResolvedValueOnce(Response.json({ visit_id: first.id, replayed: true }));
  await user.click(form.getByText("Retry visit"));
  await screen.findByText("Site visits · 1 completed");
  expect(screen.getByText("Visit logged")).toBeTruthy();
  expect(fetch.mock.calls[0][1].body).toBe(fetch.mock.calls[1][1].body);
  const sent = JSON.parse(fetch.mock.calls[1][1].body);
  expect(sent).toEqual({
    request_id: expect.any(String),
    event_id: event.id,
    visited_at: first.visited_at,
    note: null,
  });
  const second = { ...first, number: 2, id: crypto.randomUUID() };
  vi.mocked(readVisits).mockResolvedValue([second, first]);
  fetch.mockResolvedValueOnce(Response.json({ visit_id: second.id }));
  const next = await open();
  fireEvent.change(next.getByLabelText("Visit date"), { target: { value: "2026-12-10" } });
  await user.click(next.getByRole("button", { name: "Log a visit" }));
  await screen.findByText("Site visits · 2 completed");
  expect(screen.getAllByText("Logged by Tejas")).toHaveLength(2);
  expect(screen.getAllByText("10 Dec · 12:05 am")).toHaveLength(2);
  expect(JSON.parse(fetch.mock.calls[2][1].body).request_id).not.toBe(sent.request_id);
  expect(onChanged).toHaveBeenCalledTimes(2);
});

it("retries a failed refresh independently after a committed save", async () => {
  const { user, fetch, open, onChanged } = await setup();
  const form = await open();
  fetch.mockResolvedValueOnce(Response.json({ visit_id: crypto.randomUUID() }));
  vi.mocked(readVisits).mockRejectedValueOnce(Error());
  await user.click(form.getByRole("button", { name: "Log a visit" }));
  expect(await screen.findByText("Try again")).toBeTruthy();
  expect(screen.queryByText("No completed visits yet.")).toBeNull();
  await user.click(screen.getByText("Try again"));
  await screen.findByText("No completed visits yet.");
  expect(onChanged).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
});

it("does not send the previous rep’s draft after an account change", async () => {
  const { user, fetch, open, view, onChanged } = await setup();
  const form = await open();
  session.user.id = "new-user";
  await user.click(form.getByRole("button", { name: "Log a visit" }));
  expect(recheck).toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  view.rerender(<RecordView event={{ ...event, id: crypto.randomUUID() }} onChanged={onChanged} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  await screen.findByText("No completed visits yet.");
});

it("reuses an unresolved command after dismissal even when the history read predates commit", async () => {
  const { user, fetch, open } = await setup();
  const form = await open();
  fireEvent.change(form.getByLabelText("Visit date"), { target: { value: "2026-12-10" } });
  fetch.mockRejectedValueOnce(Error("timeout"));
  await user.click(form.getByRole("button", { name: "Log a visit" }));
  await form.findByRole("alert");
  await user.click(form.getByLabelText("Close"));
  await screen.findByText("No completed visits yet.");
  expect(screen.getByText("Log a separate visit")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Retry visit" }));
  const retry = within(screen.getByRole("dialog"));
  expect(retry.getByDisplayValue("2026-12-10")).toBeTruthy();
  fetch.mockResolvedValueOnce(Response.json({ visit_id: crypto.randomUUID(), replayed: true }));
  await user.click(retry.getByRole("button", { name: "Retry visit" }));
  await screen.findByText("Visit logged");
  expect(fetch.mock.calls[0][1].body).toBe(fetch.mock.calls[1][1].body);
  expect(sessionStorage.length).toBe(0);
});

it("keeps only the scoped retry ID across reload and reconciles a late commit", async () => {
  const { user, fetch, open, view, onChanged } = await setup();
  const form = await open();
  fireEvent.change(form.getByLabelText("Visit date"), { target: { value: "2026-12-10" } });
  fetch.mockRejectedValueOnce(Error("timeout"));
  await user.click(form.getByRole("button", { name: "Log a visit" }));
  await form.findByRole("alert");
  view.unmount();
  const sent = JSON.parse(fetch.mock.calls[0][1].body);
  expect(sessionStorage.length).toBe(1);
  expect(sessionStorage.getItem("crm-visit:rep:" + event.id)).toBe(sent.request_id);
  const fresh = render(<RecordView event={event} onChanged={onChanged} />);
  await screen.findByText("No completed visits yet.");
  await user.click(screen.getByRole("button", { name: "Retry visit" }));
  const retry = within(screen.getByRole("dialog"));
  expect(retry.queryByDisplayValue("2026-12-10")).toBeNull();
  fireEvent.change(retry.getByLabelText("Visit date"), { target: { value: "2026-12-10" } });
  fetch.mockRejectedValueOnce(Error("timeout"));
  await user.click(retry.getByRole("button", { name: "Retry visit" }));
  await retry.findByRole("alert");
  expect(fetch.mock.calls[1][1].body).toBe(fetch.mock.calls[0][1].body);
  await user.click(retry.getByLabelText("Close"));
  vi.mocked(readVisits).mockResolvedValue([
    {
      ...sent,
      id: crypto.randomUUID(),
      number: 1,
      recorded_by: "rep",
      recorder: { display_name: "Rep" },
      recorded_at: "2026-12-17T18:36Z",
    },
  ]);
  fresh.rerender(<RecordView event={{ ...event, revision: 2 }} onChanged={onChanged} />);
  await screen.findByText("Site visits · 1 completed");
  await screen.findByText("Visit logged");
  expect(sessionStorage.length).toBe(0);
  expect(fetch).toHaveBeenCalledTimes(2);
});

const planned = {
  id: crypto.randomUUID(),
  scheduled_at: "2026-12-18T05:00:00+05:30",
  version: 1,
  note: "Meet early",
  scheduler: { display_name: "Thejas" },
};

it.each([
  ["Schedule a visit", "Schedule a visit", "schedule"],
  ["Edit visit", "Save changes", "edit"],
])("%s has no Notes field and saves the plan without a note", async (trigger, action, operation) => {
  vi.mocked(readAppointments).mockResolvedValue([planned]);
  const { user, fetch, onChanged } = await setup();
  await user.click(screen.getByRole("button", { name: trigger }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.queryByRole("textbox")).toBeNull();
  expect(dialog.queryByText(/Notes|characters/)).toBeNull();
  // Editing keeps the plan's time but clears its old note.
  expect(dialog.queryByDisplayValue(planned.note)).toBeNull();
  fetch.mockResolvedValueOnce(Response.json({ appointment_id: planned.id }));
  await user.click(dialog.getByRole("button", { name: action }));
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][0]).toBe("/api/crm/appointments");
  const sent = JSON.parse(fetch.mock.calls[0][1].body);
  expect(sent).toMatchObject({ operation, note: null });
  expect(parseAppointment(sent).note).toBeNull();
  expect(onChanged).toHaveBeenCalledOnce();
});

it("schedules for the future, retries the exact save, and keeps plans separate from the count", async () => {
  const { user, fetch, onChanged } = await setup();
  const trigger = screen.getByRole("button", { name: "Schedule a visit" });
  await user.click(trigger);
  const form = within(screen.getByRole("dialog"));
  const time = form.getByLabelText("Planned time");
  const submit = form.getByRole("button", { name: "Schedule a visit" });
  fireEvent.change(time, { target: { value: "00:05" } });
  await user.click(submit);
  expect(form.getByRole("alert").textContent).toContain("future");
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.change(time, { target: { value: "05:00" } });
  fetch.mockRejectedValueOnce(Error());
  await user.click(submit);
  await form.findByRole("alert");
  expect(onChanged).not.toHaveBeenCalled();
  vi.mocked(readAppointments).mockResolvedValue([planned]);
  fetch.mockResolvedValueOnce(Response.json({ appointment_id: planned.id }));
  await user.click(form.getByText("Retry visit"));
  expect(fetch.mock.calls[0][0]).toBe("/api/crm/appointments");
  expect(fetch.mock.calls[1][1].body).toBe(fetch.mock.calls[0][1].body);
  expect(parseAppointment(JSON.parse(fetch.mock.calls[0][1].body))).toMatchObject({
    operation: "schedule",
    scheduled_at: planned.scheduled_at,
    note: null,
  });
  expect(await screen.findByText("Scheduled by Tejas")).toBeTruthy();
  expect(screen.getByText("Site visits · 0 completed")).toBeTruthy();
  expect(onChanged).toHaveBeenCalledOnce();
});
it("edits only the selected appointment, cancels without saving and completes with actual time", async () => {
  const second = { ...planned, id: crypto.randomUUID(), note: "Other plan" };
  vi.mocked(readAppointments).mockResolvedValueOnce([planned, second]);
  const { user, fetch, onChanged } = await setup();
  const card = within(screen.getAllByRole("article")[0]);
  await user.click(card.getByText("Edit visit"));
  const edit = within(screen.getByRole("dialog"));
  expect(edit.getByDisplayValue("05:00")).toBeTruthy();
  fireEvent.change(edit.getByLabelText("Planned time"), { target: { value: "07:00" } });
  await user.click(edit.getByLabelText("Close"));
  expect(fetch).not.toHaveBeenCalled();
  await user.click(card.getByText("Edit visit"));
  const form = within(screen.getByRole("dialog"));
  expect(form.getByDisplayValue("05:00")).toBeTruthy();
  fireEvent.change(form.getByLabelText("Planned time"), { target: { value: "06:00" } });
  const updated = { ...planned, version: 2, scheduled_at: "2026-12-18T06:00:00+05:30" };
  vi.mocked(readAppointments).mockResolvedValue([updated, second]);
  fetch.mockResolvedValueOnce(Response.json({ appointment_id: planned.id }));
  await user.click(form.getByText("Save changes"));
  expect(parseAppointment(JSON.parse(fetch.mock.calls[0][1].body))).toMatchObject({
    operation: "edit",
    appointment_id: planned.id,
    version: 1,
    scheduled_at: updated.scheduled_at,
    note: null,
  });
  await screen.findByText(/6:00 am/);
  await user.click(screen.getAllByText("Mark complete")[0]);
  const done = within(screen.getByRole("dialog"));
  expect(done.getByDisplayValue("00:05")).toBeTruthy();
  const time = done.getByLabelText("Visit time");
  fireEvent.change(time, { target: { value: "00:06" } });
  await user.click(done.getByText("Mark complete"));
  expect(done.getByRole("alert").textContent).toContain("earlier");
  fireEvent.change(time, { target: { value: "00:01" } });
  vi.mocked(readAppointments).mockResolvedValue([second]);
  vi.mocked(readVisits).mockResolvedValue([
    {
      id: crypto.randomUUID(),
      number: 1,
      recorded_by: "rep",
      request_id: crypto.randomUUID(),
      visited_at: "2026-12-18T00:01:00+05:30",
      recorded_at: "2026-12-18T00:05:00+05:30",
      note: null,
      recorder: { display_name: "Yasmin" },
    },
  ]);
  fetch.mockResolvedValueOnce(Response.json({ appointment_id: planned.id }));
  await user.dblClick(done.getByText("Mark complete"));
  await screen.findByText("Site visits · 1 completed");
  expect(screen.getByText("Other plan")).toBeTruthy();
  expect(screen.queryByText(planned.note)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(parseAppointment(JSON.parse(fetch.mock.calls[1][1].body))).toMatchObject({
    operation: "complete",
    appointment_id: planned.id,
    version: 2,
    visited_at: "2026-12-18T00:01:00+05:30",
    note: null,
  });
  expect(onChanged).toHaveBeenCalledTimes(2);
});

it("deletes a scheduled visit only after confirmation", async () => {
  vi.mocked(readAppointments).mockResolvedValue([planned]);
  const { user, fetch, onChanged } = await setup();
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  await user.click(screen.getByText("Edit visit"));
  const form = within(screen.getByRole("dialog"));
  await user.click(form.getByRole("button", { name: "Delete visit" }));
  expect(confirm).toHaveBeenCalledWith(
    "Delete this scheduled visit? It will be removed from Today and the event.",
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog")).toBeTruthy();
  confirm.mockReturnValue(true);
  vi.mocked(readAppointments).mockResolvedValue([]);
  fetch.mockResolvedValueOnce(Response.json({ appointment_id: planned.id, replayed: false }));
  await user.click(form.getByRole("button", { name: "Delete visit" }));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][0]).toBe("/api/crm/appointments");
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    operation: "delete",
    event_id: event.id,
    request_id: expect.any(String),
    appointment_id: planned.id,
    version: planned.version,
    note: null,
  });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(screen.queryByText(planned.note)).toBeNull());
  expect(onChanged).toHaveBeenCalledOnce();
});

it("offers Delete visit only when editing a plan", async () => {
  vi.mocked(readAppointments).mockResolvedValue([planned]);
  const { user, open } = await setup();
  for (const trigger of ["Schedule a visit", "Mark complete"]) {
    await user.click(screen.getByRole("button", { name: trigger }));
    expect(within(screen.getByRole("dialog")).queryByText("Delete visit")).toBeNull();
    await user.click(within(screen.getByRole("dialog")).getByLabelText("Close"));
  }
  expect((await open()).queryByText("Delete visit")).toBeNull();
});

it("checks an empty visit history once and never shows a stale plan after conflict", async () => {
  vi.mocked(readAppointments).mockResolvedValueOnce([]);
  const { user, fetch, onChanged, view } = await setup();
  expect(recheck).not.toHaveBeenCalled();
  vi.mocked(readAppointments).mockResolvedValue([planned]);
  view.rerender(<RecordView event={{ ...event, revision: 2 }} onChanged={onChanged} />);
  await user.click(await screen.findByText("Mark complete"));
  const form = within(screen.getByRole("dialog"));
  fetch.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  await user.click(form.getByText("Mark complete"));
  expect((await form.findByRole("alert")).textContent).toContain("record changed");
  expect(form.getByLabelText("Visit time").hasAttribute("disabled")).toBe(true);
  vi.mocked(readAppointments).mockResolvedValue([]);
  await user.click(form.getByText("Mark complete"));
  expect(fetch).toHaveBeenCalledOnce();
  await user.click(form.getByLabelText("Close"));
  expect(onChanged).toHaveBeenCalledOnce();
  await screen.findByText("No completed visits yet.");
  expect(screen.queryByRole("article")).toBeNull();
});

it("does not offer scheduling on a closed event", async () => {
  const { view, onChanged } = await setup();
  view.rerender(<RecordView event={{ ...event, stage: "lost" }} onChanged={onChanged} />);
  expect(screen.queryByText("Schedule a visit")).toBeNull();
  expect(screen.getByText("Log a visit")).toBeTruthy();
});

it("keeps only a scheduling key across reload and retries a lost response without another appointment", async () => {
  const { user, fetch, view, onChanged } = await setup();
  await user.click(screen.getByRole("button", { name: "Schedule a visit" }));
  const form = within(screen.getByRole("dialog"));
  fetch.mockRejectedValueOnce(Error("timeout"));
  await user.click(form.getByRole("button", { name: "Schedule a visit" }));
  await form.findByRole("alert");
  view.unmount();
  const request = JSON.parse(fetch.mock.calls[0][1].body);
  expect(sessionStorage.getItem("crm-visit:rep:" + event.id)).toBe("schedule:" + request.request_id);
  vi.setSystemTime(new Date(Date.now() + 30 * 60 * 1000));
  render(<RecordView event={event} onChanged={onChanged} />);
  await screen.findByText("No completed visits yet.");
  await user.click(screen.getByRole("button", { name: "Retry visit" }));
  const retry = within(screen.getByRole("dialog"));
  const date = retry.getByLabelText("Planned date") as HTMLInputElement;
  const time = retry.getByLabelText("Planned time") as HTMLInputElement;
  expect([date.value, time.value]).toEqual(["", ""]);
  await user.click(retry.getByRole("button", { name: "Retry visit" }));
  expect(fetch).toHaveBeenCalledOnce();
  fireEvent.change(date, { target: { value: "2026-12-18" } });
  fireEvent.change(time, { target: { value: "01:05" } });
  fetch.mockResolvedValueOnce(Response.json({ appointment_id: planned.id, replayed: true }));
  await user.click(retry.getByRole("button", { name: "Retry visit" }));
  expect(fetch.mock.calls[1][1].body).toBe(fetch.mock.calls[0][1].body);
  expect(sessionStorage.length).toBe(0);
});

it("discards a snapshot split by another rep completing an appointment", async () => {
  vi.mocked(readAppointments).mockResolvedValueOnce([planned]).mockResolvedValueOnce([]);
  const actual = {
    id: crypto.randomUUID(),
    number: 1,
    recorded_by: "other",
    request_id: crypto.randomUUID(),
    recorder: { display_name: "Yasmin" },
    visited_at: "2026-01-01T10:00:00Z",
    recorded_at: "2026-01-01T10:01:00Z",
    note: "Gate visit",
  };
  vi.mocked(readVisits).mockResolvedValue([actual]);
  vi.mocked(changedVisitRevision).mockResolvedValueOnce(2);
  render(<RecordView event={event} onChanged={vi.fn()} />);
  await screen.findByText("Gate visit");
  expect(screen.queryByRole("article")).toBeNull();
  expect(readVisits).toHaveBeenCalledTimes(2);
  expect(readAppointments).toHaveBeenCalledTimes(2);
  expect(vi.mocked(changedVisitRevision).mock.calls.map((call) => call[2])).toEqual([1, 2]);
});

const logged: Visit = {
  id: crypto.randomUUID(),
  number: 2,
  recorded_by: "rep",
  request_id: crypto.randomUUID(),
  visited_at: "2026-12-10T10:00:00+05:30",
  recorded_at: "2026-12-10T10:05:00+05:30",
  recorder: { display_name: "Yasmin" },
  note: null,
};
const row = () => screen.getByRole("button", { name: /Site visit 2/ });

it("reveals Delete on a logged visit by tap and hides it on a second tap", async () => {
  const { user, fetch } = await setup([logged]);
  expect(row().getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  await user.click(row());
  expect(row().getAttribute("aria-expanded")).toBe("true");
  const remove = screen.getByRole("button", { name: "Delete" });
  expect(row().getAttribute("aria-controls")).toBe(remove.id);
  expect(remove.id).toBe("delete-visit-" + logged.id);
  await user.click(row());
  expect(row().getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("reveals Delete on a left swipe and hides it on a right swipe, ignoring short or vertical drags", async () => {
  // jsdom has no PointerEvent, so pointer coordinates would otherwise be dropped.
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
      }
    },
  );
  await setup([logged]);
  const swipe = (dx: number, dy = 0) => {
    fireEvent.pointerDown(row(), { pointerId: 1, clientX: 200, clientY: 100 });
    fireEvent.pointerUp(row(), { pointerId: 1, clientX: 200 + dx, clientY: 100 + dy });
  };
  swipe(-30);
  expect(row().getAttribute("aria-expanded")).toBe("false");
  swipe(-60, 80);
  expect(row().getAttribute("aria-expanded")).toBe("false");
  swipe(-60);
  expect(row().getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  // The click a browser fires after the swipe must not toggle the row back.
  fireEvent.click(row(), { detail: 1 });
  expect(row().getAttribute("aria-expanded")).toBe("true");
  swipe(60);
  expect(row().getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
});

it("deletes a logged visit only after confirmation and reports it once", async () => {
  const { user, fetch, onChanged } = await setup([logged]);
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  await user.click(row());
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(confirm).toHaveBeenCalledWith("Delete site visit 2? It will be removed from this event.");
  expect(fetch).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  vi.mocked(readVisits).mockResolvedValue([]);
  fetch.mockResolvedValueOnce(Response.json({ visit_id: logged.id, replayed: false }));
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][0]).toBe("/api/crm/visits/delete");
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    event_id: event.id,
    request_id: expect.any(String),
    visit_id: logged.id,
  });
  expect(await screen.findByText("Visit deleted")).toBeTruthy();
  expect(onChanged).toHaveBeenCalledExactlyOnceWith(true);
  await screen.findByText("No completed visits yet.");
});

it.each([
  [409, "This visit changed"],
  [503, "Couldn’t confirm the delete"],
])("keeps a %s delete reply on screen and rereads the history", async (status, message) => {
  const { user, fetch, onChanged } = await setup([logged]);
  vi.stubGlobal("confirm", () => true);
  await user.click(row());
  fetch.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status }));
  const reads = vi.mocked(readVisits).mock.calls.length;
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect((await screen.findByRole("alert")).textContent).toContain(message);
  await waitFor(() => expect(vi.mocked(readVisits).mock.calls.length).toBeGreaterThan(reads));
  expect(onChanged).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
});

it("rechecks staff access when a delete is denied", async () => {
  const { user, fetch, onChanged } = await setup([logged]);
  vi.stubGlobal("confirm", () => true);
  await user.click(row());
  fetch.mockResolvedValueOnce(Response.json({ kind: "denied" }, { status: 403 }));
  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect((await screen.findByRole("alert")).textContent).toContain("staff access");
  expect(recheck).toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
});

it("locks logged visits while a sheet is open", async () => {
  const { user, open } = await setup([logged]);
  await user.click(row());
  const form = await open();
  expect((row() as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Delete", hidden: true }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(form.getByLabelText("Close"));
  expect((row() as HTMLButtonElement).disabled).toBe(false);
});
