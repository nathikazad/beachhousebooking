// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createClient } from "@supabase/supabase-js";
import { ProgressUpdates } from ".";
import { PROGRESS_LIMIT } from "../../../utils/lib/crm/contracts";
import { readProgress } from "../../../utils/lib/crm/progress";

vi.mock("../../../utils/lib/crm/progress", async (load) => ({
  ...(await load<typeof import("../../../utils/lib/crm/progress")>()),
  readProgress: vi.fn(),
}));
const client = createClient("http://127.0.0.1:1", "synthetic", {
  auth: { persistSession: false, autoRefreshToken: false },
});
const props = {
  active: true,
  event: { id: "event", revision: 1, contacts: [], follow_ups: [] },
  client,
  staff: { id: "a", display_name: "A", auth_user_id: "user", active: true },
  recheck: vi.fn(),
  readLatest: vi.fn(),
};
const read = vi.mocked(readProgress);
const send = vi.fn();
const field = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const post = () => screen.getByRole("button", { name: /Post|Retry update/ });
const response = () => new Response(JSON.stringify({ id: "posted" }));
beforeEach(() => {
  vi.spyOn(client.auth, "getSession").mockResolvedValue({
    data: { session: { user: { id: "user" }, access_token: "synthetic" } },
    error: null,
  } as Awaited<ReturnType<typeof client.auth.getSession>>);
  read.mockResolvedValue({ history: [], names: new Map() });
  vi.stubGlobal("fetch", send);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("groups staff changes and posts by the date in India across midnight", async () => {
  const common = { event_id: "event", actor_staff_id: "a" };
  read.mockResolvedValueOnce({
    names: new Map([["a", "Asha"]]),
    history: [
      { ...common, id: "1", kind: "created", occurred_at: "2026-12-17T18:29:59Z", details: {} },
      {
        ...common,
        id: "2",
        kind: "progress_note",
        occurred_at: "2026-12-17T18:30:00Z",
        details: { body: "Check the guest count" },
      },
      { ...common, id: "3", kind: "notes_edited", occurred_at: "2026-12-17T18:31:00Z", details: {} },
    ],
  });
  render(<ProgressUpdates {...props} />);
  const [created, update, edit] = await screen.findAllByRole("listitem");
  expect(within(created).getByRole("heading").textContent).toBe("Thu, 17 Dec 2026");
  expect(within(created).getByText("11:59 pm")).toBeTruthy();
  expect(within(created).getByText("Asha created this event.")).toBeTruthy();
  expect(within(update).getByRole("heading").textContent).toBe("Fri, 18 Dec 2026");
  expect(within(update).getByText("12:00 am")).toBeTruthy();
  expect(within(update).getByText("Asha")).toBeTruthy();
  expect(within(update).getByText("Check the guest count")).toBeTruthy();
  expect(within(edit).queryByRole("heading")).toBeNull();
  expect(within(edit).getByText("Asha edited the event notes.")).toBeTruthy();
});

it("keeps long inquiry notes readable on demand without losing the open note or composer across tabs", async () => {
  const notes = "மாலை\n" + "x".repeat(10000) + "\nLast line <b>here</b>";
  read.mockResolvedValue({
    names: new Map([["a", "Asha"]]),
    history: [{
      id: "returning",
      event_id: "event",
      actor_staff_id: "a",
      occurred_at: "2026-12-17T18:31:00Z",
      kind: "inquiry_added",
      details: { inquiry: { notes } },
    }],
  });
  const { rerender } = render(<ProgressUpdates {...props} />);
  const disclosure = await screen.findByText("Event notes from this inquiry");
  const details = disclosure.closest("details")!;
  expect(details.open).toBe(false);
  fireEvent.click(disclosure);
  expect(details.open).toBe(true);
  expect(details.querySelector("p")?.textContent).toBe(notes);
  expect(details.querySelector("b")).toBeNull();
  fireEvent.change(field(), { target: { value: "Draft" } });
  rerender(<ProgressUpdates {...props} active={false} />);
  rerender(<ProgressUpdates {...props} />);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(screen.getByText("Event notes from this inquiry").closest("details")?.open).toBe(true);
  expect(field().value).toBe("Draft");
});

it("keeps the original role name through a delayed, failed correction read and retry", async () => {
  const record = (revision: number, full_name: string) => ({
    ...props.event,
    revision,
    contacts: [{
      id: "planner", event_id: "event", person_id: "person", is_primary: true,
      relationship: null, responsibilities: null,
      person: { id: "person", full_name, phone_e164: "+919876543210", created_by: "a", created_at: "2026-12-17" },
    }],
  });
  const inquiry = {
    id: "report",
    event_id: "event",
    actor_staff_id: "a",
    occurred_at: "2026-12-17T18:31:00Z",
    kind: "inquiry_added",
    details: {
      revision: 2,
      inquiry: { notes: "Garden entrance ".repeat(30) },
      reported_roles: [{ contact_id: "planner", relationship: "Planner" }],
    },
  };
  const names = new Map([["a", "Asha"]]);
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof readProgress>>>();
  read.mockResolvedValueOnce({ history: [inquiry], names }).mockReturnValueOnce(pending.promise);
  const { rerender } = render(<ProgressUpdates {...props} event={record(2, "Maya")} />);
  const summary = await screen.findByText("Event notes from this inquiry");
  fireEvent.click(summary);
  const draft = field();
  fireEvent.change(draft, { target: { value: "Check the seating" } });
  const list = screen.getByRole("region");
  list.scrollTop = 50;
  function checkHistory() {
    expect(screen.getByText("Maya").closest("dd")?.textContent).toContain("Planner");
    expect(screen.queryByText("Maya Shah")).toBeNull();
    expect(screen.getByText("Event notes from this inquiry")).toBe(summary);
    expect(summary.closest("details")?.open).toBe(true);
    expect(screen.getByDisplayValue("Check the seating")).toBe(draft);
    expect(list.scrollTop).toBe(50);
  }
  const corrected = record(3, "Maya Shah");
  rerender(<ProgressUpdates {...props} event={corrected} />);
  checkHistory();
  await act(async () => pending.reject(Error("offline")));
  checkHistory();
  read.mockResolvedValueOnce({
    names,
    history: [inquiry, {
      ...inquiry, id: "correction", kind: "contact_edited", occurred_at: "2026-12-17T18:32:00Z",
      details: { revision: 3, contact_id: "planner", name: "Maya", full_name: "Maya Shah" },
    }],
  });
  fireEvent.click(screen.getByText("Retry loading"));
  await screen.findByText("Contact edited");
  checkHistory();
  expect(props.readLatest).not.toHaveBeenCalled();

  read.mockRejectedValueOnce({ code: "42501" });
  rerender(<ProgressUpdates {...props} event={{ ...corrected, revision: 4 }} />);
  await screen.findByRole("alert");
  expect(screen.queryByText("Maya")).toBeNull();
  expect(props.recheck).toHaveBeenCalledOnce();
});

it("aborts hidden and superseded reads and ignores late failures", async () => {
  const first = Promise.withResolvers<Awaited<ReturnType<typeof readProgress>>>();
  read.mockReturnValueOnce(first.promise);
  const { rerender, unmount } = render(<ProgressUpdates {...props} />);
  const signal = read.mock.calls[0][3]!;
  expect(signal.aborted).toBe(false);
  rerender(<ProgressUpdates {...props} event={{ ...props.event, revision: 2 }} />);
  expect(signal.aborted).toBe(true);
  await screen.findByText("No updates yet.");
  await act(async () => first.reject({ code: "42501" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(props.recheck).not.toHaveBeenCalled();
  rerender(<ProgressUpdates {...props} active={false} />);
  expect(read.mock.calls[1][3]?.aborted).toBe(true);
  rerender(<ProgressUpdates {...props} />);
  unmount();
  expect(read.mock.calls[2][3]?.aborted).toBe(true);
});

it("blocks invisible submissions and keeps the draft when the event is gone", async () => {
  render(<ProgressUpdates {...props} />);
  await screen.findByText("No updates yet.");
  fireEvent.change(field(), { target: { value: " \u200b\u200d\u2800 " } });
  expect(post().hasAttribute("disabled")).toBe(true);
  fireEvent.submit(field().form!);
  send.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  fireEvent.change(field(), { target: { value: "Call tomorrow" } });
  fireEvent.click(post());
  expect((await screen.findByRole("alert")).textContent).toContain("Your update wasn’t posted");
  expect(field().value).toBe("Call tomorrow");
  expect(send).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
});

it("keeps the end of a long paste for correction and posts the complete update once", async () => {
  const user = userEvent.setup();
  render(<ProgressUpdates {...props} />);
  await screen.findByText("No updates yet.");
  const start = "QA sponsor log begins\n";
  const line = "12 parents. Call before noon. ";
  const ending = "\nLAST LINE • No deposit yet.";
  const draft = start + line.repeat(70) + ending;
  const corrected = start + line.repeat(65) + ending;
  const input = field();
  await user.click(input);
  await user.paste(draft);
  expect(input.value).toBe(draft);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("textbox", { description: /2,000.*Remove 150/ })).toBe(input);
  expect(screen.getByRole("status").textContent).toMatch(/over the 2,000-character limit/i);
  expect(post().hasAttribute("disabled")).toBe(true);
  fireEvent.submit(input.form!);
  expect(client.auth.getSession).not.toHaveBeenCalled();

  input.setSelectionRange(start.length, start.length + 5 * line.length);
  await user.keyboard("{Backspace}");
  expect(input.value).toBe(corrected);
  expect(corrected).toHaveLength(PROGRESS_LIMIT);
  expect(input.getAttribute("aria-invalid")).not.toBe("true");
  expect(screen.getByRole("textbox", { description: "2,000 of 2,000 characters" })).toBe(input);
  expect(screen.getByRole("status").textContent).toMatch(/within the character limit/i);
  await user.tab();
  expect(document.activeElement).toBe(post());
  send.mockResolvedValueOnce(response());
  await user.keyboard("{Enter}");
  await screen.findByText("Update saved");
  expect(send).toHaveBeenCalledOnce();
  expect(JSON.parse(send.mock.calls[0][1].body).body).toBe(corrected);
  expect(input.value).toBe("");
  expect(screen.getByRole("textbox", { description: "0 of 2,000 characters" })).toBe(input);
});

it("counts raw UTF-16 units including emoji and trailing line breaks without stopping typing", async () => {
  const user = userEvent.setup();
  render(<ProgressUpdates {...props} />);
  await screen.findByText("No updates yet.");
  const input = field();
  const prefix = "a".repeat(PROGRESS_LIMIT - 3);
  await user.click(input);
  await user.paste(prefix + "💬");
  expect(screen.getByRole("textbox", { description: "1,999 of 2,000 characters" })).toBe(input);
  expect(screen.getByRole("status").textContent).toBe("");
  await user.keyboard("{Enter}");
  expect(input.value).toBe(prefix + "💬\n");
  expect(post().hasAttribute("disabled")).toBe(false);
  await user.keyboard("!");
  expect(input.value).toBe(prefix + "💬\n!");
  expect(post().hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("textbox", { description: /Remove 1$/ })).toBe(input);
  await user.keyboard("{Backspace}");
  expect(screen.getByRole("status").textContent).toMatch(/within the character limit/i);
  await user.keyboard("{Enter}");
  expect(post().hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("status").textContent).toMatch(/over the 2,000-character limit/i);
  expect(send).not.toHaveBeenCalled();
});

it("keeps the draft across tabs, ignores double submits and retries the identical command", async () => {
  const { rerender } = render(<ProgressUpdates {...props} active={false} />);
  expect(read).not.toHaveBeenCalled();
  rerender(<ProgressUpdates {...props} />);
  await screen.findByText("No updates yet.");
  fireEvent.change(field(), { target: { value: "   " } });
  expect(post().hasAttribute("disabled")).toBe(true);
  fireEvent.change(field(), { target: { value: "  message  " } });
  send.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(response());
  fireEvent.click(post());
  fireEvent.submit(field().form!);
  await screen.findByRole("alert");
  expect(send).toHaveBeenCalledTimes(1);
  rerender(<ProgressUpdates {...props} active={false} />);
  rerender(<ProgressUpdates {...props} />);
  expect(field().value).toBe("  message  ");
  fireEvent.click(post());
  await waitFor(() => expect(field().value).toBe(""));
  expect(send.mock.calls[0][1].body).toBe(send.mock.calls[1][1].body);
  expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({
    event_id: "event",
    request_id: expect.any(String),
    body: "message",
  });
});

it("does not turn a successful post with a failed refresh into another send", async () => {
  render(<ProgressUpdates {...props} />);
  await screen.findByText("No updates yet.");
  read.mockRejectedValueOnce(new Error("offline"));
  send.mockResolvedValueOnce(response());
  fireEvent.change(field(), { target: { value: "Remember this" } });
  fireEvent.click(post());
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Update saved. Couldn’t load the latest updates.");
  fireEvent.click(within(alert).getByText("Retry loading"));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(read).toHaveBeenCalledTimes(3);
  expect(field().value).toBe("");
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps edited text on changed retry and isolates another event or staff member", async () => {
  const { rerender } = render(<ProgressUpdates {...props} />);
  send.mockResolvedValueOnce(new Response(JSON.stringify({ kind: "changed_retry" }), { status: 409 }));
  fireEvent.change(field(), { target: { value: "Edited" } });
  fireEvent.click(post());
  await screen.findByText(/earlier update was saved/);
  expect(field().value).toBe("Edited");
  rerender(<ProgressUpdates {...props} event={{ ...props.event, id: "other" }} />);
  expect(field().value).toBe("");
  fireEvent.change(field(), { target: { value: "Unsent" } });
  rerender(<ProgressUpdates {...props} staff={{ ...props.staff, id: "b", auth_user_id: "other" }} />);
  expect(field().value).toBe("");
  fireEvent.change(field(), { target: { value: "Private" } });
  fireEvent.click(post());
  await waitFor(() => expect(props.recheck).toHaveBeenCalled());
  expect(send).toHaveBeenCalledTimes(1);
});
