// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { stubDialog } from "../ui/stubDialog";
import { StageSheet } from "./StageSheet";

vi.mock("../session", () => ({
  useCrmSession: () => ({
    staff: { auth_user_id: "rep" },
    client: {
      auth: {
        getSession: async () => ({ data: { session: { user: { id: "rep" }, access_token: "fixture" } } }),
      },
    },
  }),
}));
const post = vi.fn();
const button = (name: string) => screen.getByRole("button", { name });
beforeEach(() => {
  stubDialog();
  vi.stubGlobal("fetch", post);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
function sheet(stage: string, extra: Partial<EventRecord> = {}) {
  const props = {
    event: { stage, id: "id", revision: 3, ...extra } as EventRecord,
    onDismiss: vi.fn(),
    onPending: vi.fn(),
    onLost: vi.fn(),
    onChanged: vi.fn(),
  };
  render(<StageSheet {...props} />);
  return props;
}

it.each(["new_inquiry", "quote_sent", "pre_confirmed", "confirmed", "lost"])(
  "shows the same five stages for %s and dismisses the current choice",
  (stage) => {
    const { onDismiss } = sheet(stage);
    const rows = screen.getAllByRole("button").filter((b) => b.hasAttribute("aria-pressed"));
    expect(rows.map((b) => b.querySelector("span")?.firstChild?.textContent)).toEqual([
      "New inquiry",
      "Quote sent",
      "Pre-confirmed",
      "Confirmed",
      "Lost",
    ]);
    const current = screen.getByRole("button", { pressed: true });
    if (stage === "pre_confirmed" || stage === "confirmed") {
      expect(rows.filter((row) => !row.matches(":disabled"))).toEqual([current]);
    } else {
      expect(rows.filter((row) => row.matches(":disabled"))).toEqual(rows.slice(2, 4));
    }
    fireEvent.click(current);
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(post).not.toHaveBeenCalled();
  },
);

it.each(["lost", "new_inquiry"])(
  "updates %s to Quote sent without a price, reusing the request after a lost response",
  async (stage) => {
    const { onChanged } = sheet(stage);
    post.mockRejectedValueOnce(Error()).mockResolvedValueOnce(Response.json({ id: "id", replayed: true }));
    fireEvent.click(button("Quote sent"));
    fireEvent.click(await screen.findByRole("button", { name: "Retry save" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("replayed"));
    expect(post.mock.calls[0][0]).toBe("/api/crm/open-stage");
    expect(post.mock.calls[0][1].body).toBe(post.mock.calls[1][1].body);
    expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({
      event_id: "id",
      revision: 3,
      stage: "quote_sent",
      request_id: expect.any(String),
    });
  },
);

it("opens loss reasons without posting", () => {
  const { onLost } = sheet("new_inquiry");
  fireEvent.click(button("Lost"));
  expect(onLost).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled();
});

it("requires explicit reassignment to reopen when the last owner is inactive", async () => {
  const { onChanged } = sheet("lost", { owner: { display_name: "Former rep", active: false } });
  expect(button("New inquiry").matches(":disabled")).toBe(true);
  fireEvent.click(screen.getByRole("checkbox"));
  post.mockResolvedValueOnce(Response.json({ id: "id" }));
  fireEvent.click(button("New inquiry"));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("saved"));
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({ stage: "new_inquiry", assign_to_me: true });
});

it("does not check a fallback stage until a rep verifies it", async () => {
  const { onChanged } = sheet("new_inquiry", { manual_stage_unknown: true });
  expect(screen.queryByRole("button", { pressed: true })).toBeNull();
  post.mockResolvedValueOnce(Response.json({ id: "id" }));
  fireEvent.click(button("New inquiry"));
  await waitFor(() => expect(onChanged).toHaveBeenCalledWith("saved"));
});

it("directs the rep to reassign an inactive owner before changing manual stage", () => {
  sheet("new_inquiry", { owner: { display_name: "Former rep", active: false } });
  expect(screen.getByText(/Choose an active owner/)).toBeTruthy();
  expect(button("Quote sent").matches(":disabled")).toBe(true);
  expect(post).not.toHaveBeenCalled();
});
