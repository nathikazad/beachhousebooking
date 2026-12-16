// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  findPeopleByPhone,
  listActiveStaff,
  getCurrentStaff,
  findSubmission,
} from "../../../utils/lib/crm/reads";
import { stubDialog } from "../ui/stubDialog";
import { Intake } from "./Intake";

vi.mock("../../../utils/lib/crm/reads", () => ({
  findPeopleByPhone: vi.fn(),
  listActiveStaff: vi.fn(),
  findSubmission: vi.fn(),
  getCurrentStaff: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const staff = {
  id: crypto.randomUUID(),
  auth_user_id: crypto.randomUUID(),
  display_name: "Demo One",
  active: true,
};
const other = { ...staff, id: crypto.randomUUID(), display_name: "Demo Two" };
const id = crypto.randomUUID();
const field = (label: string, index = 0) => screen.getAllByLabelText(label)[index] as HTMLInputElement;
const change = (label: string, value: string, index = 0) =>
  fireEvent.change(field(label, index), { target: { value } });
const button = (name: string) => screen.getAllByRole("button", { name }).at(-1)!;
function start() {
  stubDialog();
  vi.mocked(listActiveStaff).mockResolvedValue([staff, other]);
  vi.mocked(getCurrentStaff).mockResolvedValue(staff);
  vi.mocked(findPeopleByPhone).mockResolvedValue([]);
  const session = { user: { id: staff.auth_user_id }, access_token: "test" };
  const client = { auth: { getSession: async () => ({ data: { session } }) } } as unknown as SupabaseClient;
  const router = { beforePopState: vi.fn(), asPath: "/crm/new" };
  const props = {
    router,
    client,
    staff,
    recheck: vi.fn(),
    onSaved: vi.fn(),
    onOpen: vi.fn(),
    onCancel: vi.fn(),
  };
  const post = vi.fn();
  vi.stubGlobal("fetch", post);
  const user = userEvent.setup();
  const view = render(<Intake {...props} />);
  return {
    ...props,
    session,
    post,
    view,
    click: async (name: string) => {
      await user.click(button(name));
      if (name === "Continue")
        await waitFor(() => expect((button("Save event") as HTMLButtonElement).disabled).toBe(false));
    },
  };
}
async function toReview(click: (name: string) => Promise<void>) {
  change("Full name", "Demo Caller");
  change("Mobile number", "98765 43210");
  await click("Next");
  await click("Add function");
  change("Function", "Wedding");
  change("Guests", "0");
  await click("Save function");
  await click("Next");
  await click("Review");
}
it("checks matches, handles failure and cancellation, and saves only as a new person", async () => {
  const { click, onCancel, post } = start();
  change("Full name", "Demo Caller");
  change("Mobile number", "123");
  expect((button("Next") as HTMLButtonElement).disabled).toBe(true);
  change("Mobile number", "00447911123456");
  await click("Back");
  await click("Keep editing");
  expect(onCancel).not.toHaveBeenCalled();
  vi.mocked(findPeopleByPhone)
    .mockRejectedValueOnce(Error("private"))
    .mockResolvedValue([
      { id, phone_e164: "+447911123456", full_name: "Other", created_at: "", created_by: staff.id },
    ]);
  await click("Next");
  expect(screen.getByRole("alert").textContent).toContain("Couldn’t check");
  await click("Next");
  await click("Check contact");
  expect(field("Mobile number").value).toBe("00447911123456");
  await click("Next");
  await click("Create a separate person");
  await click("Add function");
  change("Function", "Reception");
  await click("Save function");
  await click("Next");
  await click("Review");
  await click("Continue");
  post.mockResolvedValue(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  const [person] = JSON.parse(post.mock.calls[0][1].body).contacts;
  expect(person.phone).toBe("+447911123456");
  expect(person.existing_person_id).toBeUndefined();
});

it("opens inquiry fields directly from review and keeps notes with budget", async () => {
  const { click } = start();
  await toReview(click);
  await click("Edit inquiry");
  change("Date received", "2026-12-11");
  await click("Done");
  expect(screen.getByText("11 Dec 2026")).toBeTruthy();
  await click("Edit budget");
  change("Event notes · Optional", "Call after four");
  await click("Done");
  expect(screen.getByText("Call after four").closest("section")?.textContent).toContain("Budget and quotes");
});

it("discards one edit, applies the next, appends reminders and replays identical bytes after a lost response", async () => {
  const { click, post, onSaved } = start();
  await toReview(click);
  expect(screen.getByText(/Date pending · Time pending/)).toBeTruthy();
  expect(screen.getByText("Budget unknown")).toBeTruthy();
  await click("Edit Wedding, function 1");
  change("Guests", "30");
  await click("Back");
  expect(screen.getByText("0 guests")).toBeTruthy();
  await click("Edit budget");
  change("Customer budget (₹)", "1.05");
  await click("Done");
  expect(screen.getByText("₹1.05")).toBeTruthy();
  await click("Continue");
  expect(field("Event owner").value).toBe(staff.id);
  change("Event owner", other.id);
  change("Note · Optional", "Call after lunch");
  await click("+ Add another follow-up");
  change("Who will follow up?", other.id, 1);
  change("Time (IST)", "00:05", 1);
  fireEvent.click(screen.getAllByLabelText("Send quote")[1]);
  let reject!: () => void;
  post.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  const save = button("Save event");
  fireEvent.click(save);
  fireEvent.click(save);
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  reject();
  await screen.findByText("Retry save");
  expect(field("Note · Optional").value).toBe("Call after lunch");
  expect(onSaved).not.toHaveBeenCalled();
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: true }));
  await click("Retry save");
  expect(onSaved).toHaveBeenCalledOnce();
  const request = post.mock.calls[0][1];
  expect(post.mock.calls[1][1].body).toBe(request.body);
  expect(request.headers.Authorization).toBe("Bearer test");
  const command = JSON.parse(request.body);
  expect(command).toMatchObject({
    owner_staff_id: other.id,
    budget_paise: 105,
    follow_ups: [
      {
        assignee_staff_id: staff.id,
        note: "Call after lunch",
        recipient_key: command.contacts[0].key,
        action: "call",
      },
      {
        assignee_staff_id: other.id,
        action: "send_quote",
        due_at: expect.stringMatching(/T00:05:00\+05:30$/),
      },
    ],
  });
  expect(findPeopleByPhone).toHaveBeenCalledTimes(2);
});

it("recovers a conflicting save without silently dropping new edits", async () => {
  const { click, post, onSaved, onOpen } = start();
  await toReview(click);
  await click("Continue");
  post.mockResolvedValue(Response.json({ kind: "changed_retry" }, { status: 409 }));
  vi.mocked(findSubmission).mockResolvedValue(id);
  await click("Save event");
  expect(screen.getByText("Wedding", { selector: "h3" })).toBeTruthy();
  expect(onSaved).not.toHaveBeenCalled();
  vi.stubGlobal("confirm", () => true);
  await click("Open saved event");
  expect(onOpen).toHaveBeenCalledWith(id);
});

it("rechecks approval when a revoked account gets no phone matches", async () => {
  const { click, recheck, post } = start();
  change("Full name", "Demo");
  change("Mobile number", "9876543210");
  vi.mocked(getCurrentStaff).mockResolvedValueOnce(null);
  await click("Next");
  expect(recheck).toHaveBeenCalledOnce();
  expect(field("Full name").value).toBe("Demo");
  expect(post).not.toHaveBeenCalled();
});

it("keeps input and makes an inactive assignee explicit after a rejected save", async () => {
  const { click, post } = start();
  await toReview(click);
  await click("Continue");
  change("Who will follow up?", other.id);
  change("Note · Optional", "Keep my note");
  vi.mocked(listActiveStaff).mockResolvedValueOnce([staff]);
  post.mockResolvedValueOnce(Response.json({ kind: "invalid" }, { status: 400 }));
  await click("Save event");
  expect(field("Who will follow up?").value).toBe("");
  expect((button("Save event") as HTMLButtonElement).disabled).toBe(true);
  change("Who will follow up?", staff.id);
  expect(field("Note · Optional").value).toBe("Keep my note");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  const commands = post.mock.calls.map(([, req]) => JSON.parse(req.body));
  expect(commands[1].request_id).toBe(commands[0].request_id);
  expect(commands[1].follow_ups[0].assignee_staff_id).toBe(staff.id);
});

it("guards the transition from review to Save and intercepts browser Back while busy", async () => {
  const { click, post, router } = start();
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  const back = () =>
    act(() => {
      expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
    });
  change("Full name", "Demo");
  change("Mobile number", "9876543210");
  await click("Next");
  back();
  expect(forward).toHaveBeenCalledOnce();
  expect(field("Full name").value).toBe("Demo");
  back();
  await click("Keep editing");
  await toReview(click);
  fireEvent.click(button("Continue"));
  fireEvent.click(button("Save event"));
  expect(post).not.toHaveBeenCalled();
  expect((button("Save event") as HTMLButtonElement).disabled).toBe(true);
  await waitFor(() => expect((button("Save event") as HTMLButtonElement).disabled).toBe(false));
  post.mockReturnValueOnce(new Promise(() => {}));
  await click("Save event");
  back();
  expect(screen.getByText("Saving…")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("keeps an exact replay after denial or a non-JSON outage and never reposts for failed navigation", async () => {
  const { click, post, recheck, onSaved } = start();
  await toReview(click);
  await click("Continue");
  post
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response("<html>", { status: 504 }))
    .mockResolvedValueOnce(Response.json({ event_id: id, replayed: true }));
  onSaved.mockRejectedValueOnce(Error("interrupted"));
  await click("Save event");
  expect(recheck).toHaveBeenCalledOnce();
  await click("Retry save");
  await click("Retry save");
  expect(screen.getByRole("alert").textContent).toContain("Event saved");
  await click("Open Events");
  expect(post).toHaveBeenCalledTimes(3);
  expect(new Set(post.mock.calls.map(([, req]) => req.body)).size).toBe(1);
  expect(onSaved).toHaveBeenCalledTimes(2);
  expect(onSaved).toHaveBeenLastCalledWith(id);
});

it("unlocks the original notes on an HTML 413 so the rep can shorten them", async () => {
  const { click, post, onSaved } = start();
  await toReview(click);
  await click("Continue");
  change("Note · Optional", "Long note");
  post
    .mockResolvedValueOnce(new Response("Body exceeded limit", { status: 413 }))
    .mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  expect(screen.getByRole("alert").textContent).toContain("Shorten");
  expect(field("Note · Optional").value).toBe("Long note");
  change("Note · Optional", "Short");
  await click("Save event");
  expect(onSaved).toHaveBeenCalledWith(id);
  expect(JSON.parse(post.mock.calls[1][1].body).follow_ups[0].note).toBe("Short");
});

it("updates India day shortcuts at midnight without moving the chosen date", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-17T18:29:59Z"));
  const { click } = start();
  await toReview(click);
  await click("Continue");
  expect(field("Reminder date").value).toBe("2026-12-18");
  vi.setSystemTime(new Date("2026-12-17T18:30:01Z"));
  fireEvent.focus(window);
  expect((field("Today") as HTMLInputElement).checked).toBe(true);
  fireEvent.click(field("Tomorrow"));
  expect(field("Reminder date").value).toBe("2026-12-19");
});

it("never submits as a newly signed-in user", async () => {
  const { click, post, session, recheck } = start();
  await toReview(click);
  await click("Continue");
  session.user.id = crypto.randomUUID();
  await click("Save event");
  expect(post).not.toHaveBeenCalled();
  expect(recheck).toHaveBeenCalledOnce();
});

it("keeps the whole wedding across intake, review, browser Back and submission", async () => {
  const { click, post, router } = start();
  change("Full name", "Wedding Caller");
  change("Mobile number", "9876543210");
  await click("Next");
  expect(button("Next").hasAttribute("disabled")).toBe(true);
  for (const [name, day, guests] of [
    ["Wedding", "14", "120"],
    ["Haldi", "12", "60"],
    ["Sangeet", "13", "100"],
  ]) {
    await click("Add function");
    expect(field("Function").value).toBe("");
    change("Function", name);
    change("Guests", guests);
    change("Date", "2027-02-" + day);
    change("Schedule notes · Optional", name + " plans");
    await click("Save function");
  }
  const names = () => screen.getAllByRole("listitem").map((item) => item.querySelector("h3")?.textContent);
  expect(names()).toEqual(["Haldi", "Sangeet", "Wedding"]);
  await click("Next");
  await click("Review");
  await click("Edit Sangeet, function 2");
  change("Guests", "110");
  await click("Delete");
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  act(() => {
    router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" });
  });
  expect(forward).toHaveBeenCalledOnce();
  expect(field("Guests").value).toBe("110");
  await click("Done");
  expect(names()).toEqual(["Haldi", "Sangeet", "Wedding"]);
  await click("Continue");
  expect(screen.getByText("Haldi, Sangeet, Wedding")).toBeTruthy();
  post.mockResolvedValue(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  const data = JSON.parse(post.mock.calls[0][1].body);
  expect(data.functions).toHaveLength(3);
  expect(data.functions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "Haldi", guest_count: 60, notes: "Haldi plans" }),
      expect.objectContaining({ name: "Wedding", guest_count: 120, notes: "Wedding plans" }),
      expect.objectContaining({ name: "Sangeet", guest_count: 110, notes: "Sangeet plans" }),
    ]),
  );
});

it("requires a replacement or Undo when the only draft function is removed in review", async () => {
  const { click } = start();
  await toReview(click);
  await click("Edit Wedding, function 1");
  await click("Delete");
  await click("Delete");
  expect(button("Continue").hasAttribute("disabled")).toBe(true);
  expect(screen.getByText("What’s planned?")).toBeTruthy();
  expect(button("Add function")).toBeTruthy();
  await click("Undo");
  expect(button("Continue").hasAttribute("disabled")).toBe(false);
});
