// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readVisits, type Visit } from "../../../utils/lib/crm/visits";
import { stubDialog } from "../ui/stubDialog";
import { SiteVisits, useVisitHistory } from ".";
vi.mock("../../../utils/lib/crm/reads", () => ({ assertCurrentStaff: async () => {} }));
function RecordView({
  event,
  onChanged,
}: {
  event: { id: string; revision: number };
  onChanged: () => void;
}) {
  const [writes, setWrites] = React.useState(0);
  const record = { ...event, revision: event.revision + writes };
  const history = useVisitHistory(record);
  return (
    <SiteVisits
      event={record}
      history={history}
      onChanged={(committed) => {
        if (committed) setWrites((n) => n + 1);
        onChanged();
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
}));

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  session.user.id = "original";
});
const event = { id: crypto.randomUUID(), revision: 1 };
async function setup() {
  stubDialog();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-17T18:35:00Z"));
  const user = userEvent.setup();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const onChanged = vi.fn();
  vi.mocked(readVisits).mockResolvedValue([]);
  const view = render(<RecordView event={event} onChanged={onChanged} />);
  await screen.findByText("No completed visits yet.");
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
  fireEvent.change(form.getByLabelText("Visit time"), { target: { value: "00:06" } });
  await user.type(form.getByRole("textbox"), "Cancelled");
  await user.click(form.getByText("Log a visit", { selector: "button" }));
  expect(form.getByRole("alert").textContent).toContain("Schedule a visit");
  await user.click(form.getByLabelText("Close"));
  expect(fetch).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
  expect((await open()).getByDisplayValue("")).toBeTruthy();
});

it("holds pending, retries a lost reply unchanged and lets an identical return visit through", async () => {
  const { user, open, fetch, onChanged } = await setup();
  const form = await open();
  fireEvent.change(form.getByLabelText("Visit date"), { target: { value: "2026-12-10" } });
  await user.type(form.getByRole("textbox"), " Backdated ");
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
  expect((form.getByRole("textbox") as HTMLTextAreaElement).disabled).toBe(true);
  const first: Visit = {
    number: 1,
    recorded_by: "rep",
    request_id: crypto.randomUUID(),
    id: crypto.randomUUID(),
    visited_at: "2026-12-10T00:05:00+05:30",
    recorded_at: "2026-12-17T18:35Z",
    recorder: { display_name: "Thejas" },
    note: "Backdated",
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
    note: first.note,
  });
  const second = { ...first, number: 2, id: crypto.randomUUID() };
  vi.mocked(readVisits).mockResolvedValue([second, first]);
  fetch.mockResolvedValueOnce(Response.json({ visit_id: second.id }));
  const next = await open();
  fireEvent.change(next.getByLabelText("Visit date"), { target: { value: "2026-12-10" } });
  await user.type(next.getByRole("textbox"), "Backdated");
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
  await user.type(form.getByRole("textbox"), "Private draft");
  expect(form.getByRole("textbox").getAttribute("maxlength")).toBe("2000");
  fetch.mockRejectedValueOnce(Error("timeout"));
  await user.click(form.getByRole("button", { name: "Log a visit" }));
  await form.findByRole("alert");
  await user.click(form.getByLabelText("Close"));
  await screen.findByText("No completed visits yet.");
  expect(screen.getByText("Log a separate visit")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Retry visit" }));
  const retry = within(screen.getByRole("dialog"));
  expect(retry.getByDisplayValue("Private draft")).toBeTruthy();
  fetch.mockResolvedValueOnce(Response.json({ visit_id: crypto.randomUUID(), replayed: true }));
  await user.click(retry.getByRole("button", { name: "Retry visit" }));
  await screen.findByText("Visit logged");
  expect(fetch.mock.calls[0][1].body).toBe(fetch.mock.calls[1][1].body);
  expect(sessionStorage.length).toBe(0);
});

it("keeps only the scoped retry ID across reload and reconciles a late commit", async () => {
  const { user, fetch, open, view, onChanged } = await setup();
  const form = await open();
  await user.type(form.getByRole("textbox"), "Private draft");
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
  expect(retry.queryByDisplayValue("Private draft")).toBeNull();
  await user.type(retry.getByRole("textbox"), "Private draft");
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
