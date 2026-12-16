// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createClient } from "@supabase/supabase-js";
import { ProgressUpdates } from ".";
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
  fireEvent.click(await screen.findByText("Retry loading"));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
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
