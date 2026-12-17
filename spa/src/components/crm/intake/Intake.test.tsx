// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listActiveStaff, findSubmission } from "../../../utils/lib/crm/reads";
import { stubDialog } from "../ui/stubDialog";
import { Intake } from "./Intake";

vi.mock("../../../utils/lib/crm/reads", () => ({
  listActiveStaff: vi.fn(),
  findSubmission: vi.fn(),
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
  const lookup = vi
    .fn()
    .mockImplementation(() => Response.json({ snapshot: "a".repeat(64), people: [], events: [] }));
  vi.stubGlobal("fetch", (url: string, request: RequestInit) =>
    url === "/api/crm/matches" ? lookup(url, request) : post(url, request),
  );
  const user = userEvent.setup();
  const view = render(<Intake {...props} />);
  return {
    ...props,
    session,
    post,
    lookup,
    view,
    click: async (name: string) => {
      await user.click(button(name));
      if (
        (name === "Continue" && screen.queryByText("Save event")) ||
        name === "Update existing event" ||
        name === "Create a separate event"
      )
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
const bride = "Bride’s name · If different";
const paper = "Paper form number · Optional";

it("reviews inquiry text in saved sections, cancels and clears it independently", async () => {
  const { click, post, router } = start();
  change(bride, "  மீரா  ");
  change(paper, "  0007/A-26  ");
  await toReview(click);
  const checkSections = () => {
    expect(screen.getByText("மீரா").closest("section")?.textContent).toContain("Contacts · 1");
    expect(screen.getByText("0007/A-26").closest("section")?.textContent).toContain("Inquiry details");
  };
  checkSections();
  await click("Edit inquiry");
  expect(document.activeElement).toBe(screen.getByRole("radio", { name: "Call", checked: true }));
  change(bride, "Discard me");
  change(paper, "");
  act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
  });
  checkSections();
  expect(document.activeElement).toBe(button("Edit inquiry"));
  await click("Edit contact");
  change(bride, "New bride");
  change(paper, "0042");
  await click("Done");
  expect(document.activeElement).toBe(button("Edit contact"));
  expect(screen.getByText("New bride")).toBeTruthy();
  expect(screen.getByText("0042")).toBeTruthy();
  await click("Edit contact");
  change(bride, "  ");
  await click("Done");
  expect(screen.queryByText("Bride")).toBeNull();
  expect(screen.getByText("0042")).toBeTruthy();
  await click("Edit inquiry");
  change(paper, "");
  await click("Done");
  expect(screen.queryByText("Form number")).toBeNull();
  await click("Continue");
  post.mockResolvedValue(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  const command = JSON.parse(post.mock.calls[0][1].body);
  expect(command).not.toHaveProperty("bride_name");
  expect(command).not.toHaveProperty("form_number");
  expect(command.contacts).toHaveLength(1);
});

it("checks matches, handles failure and cancellation, and saves only as a new person", async () => {
  const { click, onCancel, post, lookup } = start();
  change("Full name", "Demo Caller");
  change("Mobile number", "123");
  expect((button("Next") as HTMLButtonElement).disabled).toBe(true);
  change("Mobile number", "00447911123456");
  await click("Back");
  await click("Keep editing");
  expect(onCancel).not.toHaveBeenCalled();
  await click("Next");
  await click("Add function");
  change("Function", "Reception");
  await click("Save function");
  await click("Next");
  await click("Review");
  lookup.mockRejectedValueOnce(Error("private")).mockImplementation(() =>
    Response.json({
      snapshot: "b".repeat(64),
      people: [{ id, phone: "+447911123456", name: "Other" }],
      events: [],
    }),
  );
  await click("Continue");
  expect(screen.getByRole("alert").textContent).toContain("Couldn’t check");
  await click("Continue");
  await click("Cancel");
  expect(screen.getByRole("heading", { name: "Reception" })).toBeTruthy();
  await click("Continue");
  await click("Check phone number");
  expect(screen.queryByLabelText(bride)).toBeNull();
  expect(screen.queryByLabelText(paper)).toBeNull();
  expect(field("Mobile number").value).toBe("00447911123456");
  expect(document.activeElement).toBe(field("Mobile number"));
  await click("Done");
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Review the event" }));
  await click("Continue");
  fireEvent.click(screen.getByText("Add Demo Caller as a different person"));
  await click("Create a separate event");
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
  const { click, post, onSaved, lookup } = start();
  await toReview(click);
  change("Private progress update · Optional", "  Team handoff  ");
  expect(screen.getByText(/Date pending · Time pending/)).toBeTruthy();
  expect(screen.getByText("Budget unknown")).toBeTruthy();
  await click("Edit Wedding, function 1");
  change("Guests", "30");
  await click("Back");
  expect(screen.getByText("0 guests")).toBeTruthy();
  await click("Edit budget");
  change("Quoted amount (₹)", "9");
  await click("Back");
  expect(screen.getByText("Not quoted yet")).toBeTruthy();
  expect(document.activeElement).toBe(button("Edit budget"));
  await click("Edit budget");
  change("Customer budget (₹)", "1.05");
  change("Quoted amount (₹)", "-1");
  expect((button("Done") as HTMLButtonElement).disabled).toBe(true);
  change("Quoted amount (₹)", "3,25,000.05");
  change("Next step", "Send options");
  change("Event notes · Optional", "Include parking");
  await click("Done");
  expect(screen.getByText("₹1.05")).toBeTruthy();
  expect(document.activeElement).toBe(button("Edit budget"));
  expect(screen.getByText("₹3,25,000.05")).toBeTruthy();
  expect(screen.getByText("Send options")).toBeTruthy();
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
    progress_note: "Team handoff",
    estimate_paise: 32500005,
    next_promise: "Send options",
    notes: "Include parking",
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
  expect(lookup).toHaveBeenCalledTimes(1);
});

it("recovers a conflicting save without silently dropping new edits", async () => {
  const { click, post, onSaved, onOpen } = start();
  await toReview(click);
  await click("Continue");
  post.mockResolvedValue(Response.json({ kind: "changed_retry" }, { status: 409 }));
  vi.mocked(findSubmission).mockResolvedValue(id);
  await click("Save event");
  expect(screen.getByRole("heading", { name: "Wedding" })).toBeTruthy();
  expect(onSaved).not.toHaveBeenCalled();
  vi.stubGlobal("confirm", () => true);
  await click("Open saved event");
  expect(onOpen).toHaveBeenCalledWith(id);
});

it("rechecks approval on a denied lookup and never treats it as no matches", async () => {
  const { click, recheck, post, lookup } = start();
  await toReview(click);
  lookup.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await click("Continue");
  expect(recheck).toHaveBeenCalledOnce();
  expect(screen.getByRole("heading", { name: "Wedding" })).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
});

it("requires new decisions on a late match and retains the follow-up through an exact retry", async () => {
  const { click, post, lookup, onSaved } = start();
  change(bride, "Ira");
  change(paper, "0003-X");
  await toReview(click);
  await click("Continue");
  change("Note · Optional", "Call tomorrow");
  post.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  await click("Save event");
  expect(screen.getByRole("alert").textContent).toContain("changed");
  const personId = crypto.randomUUID();
  const snapshot = "c".repeat(64);
  lookup.mockResolvedValueOnce(
    Response.json({
      snapshot,
      people: [{ id: personId, phone: "+919876543210", name: "Other" }],
      events: [
        {
          id,
          owner: "Tejas",
          primary: "Meera",
          revision: 3,
          stage: "new_inquiry",
          people: [{ id: personId, relationship: "Planner" }],
          functions: [{ name: "Reception", date: null, venues: [] }],
        },
      ],
    }),
  );
  await click("Continue");
  fireEvent.click(screen.getByText("Use Other"));
  fireEvent.click(screen.getByRole("radio", { name: /Tejas/ }));
  await click("Update existing event");
  expect(field("Note · Optional").value).toBe("Call tomorrow");
  expect(screen.queryByLabelText("Event owner")).toBeNull();
  expect(screen.getByText("Owner · Tejas")).toBeTruthy();
  expect(screen.queryByText(/only fill empty fields/)).toBeNull();
  expect(screen.queryByText(/will not be saved on update/)).toBeNull();
  expect(screen.getAllByRole("button", { name: /^Who should we contact/ })[0].textContent).toBe("Other");
  post
    .mockRejectedValueOnce(new Error("lost"))
    .mockResolvedValueOnce(Response.json({ event_id: id, replayed: true }));
  await click("Save event");
  await click("Retry save");
  expect(post.mock.calls[1][1].body).toEqual(post.mock.calls[2][1].body);
  const payload = JSON.parse(post.mock.calls[1][1].body);
  expect(payload.match).toEqual({
    snapshot,
    people: [{ key: payload.contacts[0].key, kind: "existing", personId }],
    event: { kind: "update", eventId: id, revision: 3 },
  });
  expect(payload.contacts[0].phone).toBe("+919876543210");
  expect(payload).toMatchObject({ bride_name: "Ira", form_number: "0003-X" });
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(onSaved).toHaveBeenCalledWith(id);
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
  fireEvent.click(await screen.findByText("Save event"));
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

it("keeps the private update through review edits and publishes nothing on discard", async () => {
  const { click, post, onCancel } = start();
  await toReview(click);
  change("Private progress update · Optional", "Ask about timing");
  await click("Edit budget");
  change("Event notes · Optional", "Separate description");
  await click("Done");
  expect(field("Private progress update · Optional").value).toBe("Ask about timing");
  expect(screen.getByText("Separate description")).toBeTruthy();
  for (let i = 0; i < 4; i++) await click("Back");
  await click("Discard event");
  expect(onCancel).toHaveBeenCalledOnce();
  expect(post).not.toHaveBeenCalled();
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
  change("Customer budget (₹)", "300000");
  change("Quoted amount (₹)", "3,25,000.05");
  change("Next step", "Share options");
  await click("Review");
  change("Private progress update · Optional", "Confirm timings");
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
  expect(data.progress_note).toBe("Confirm timings");
  expect(data).toMatchObject({
    budget_paise: 30000000,
    estimate_paise: 32500005,
    next_promise: "Share options",
  });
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

const sharedNumber = [
  { id: "aaaaaa10-1234-4234-8234-123456789abc", name: "Maya", phone: "+919876543210" },
  { id: "aaaaaa20-1234-4234-8234-123456789abc", name: "Maya", phone: "+919876543210" },
];
const sameNameMatches = {
  snapshot: "d".repeat(64),
  people: sharedNumber,
  events: sharedNumber.map((person, index) => ({
    id: person.id.replace("aaaaaa", "bbbbbb"),
    stage: "quote_sent",
    revision: 2,
    primary: "Ravi",
    owner: "Tejas",
    people: [{ id: person.id, relationship: index ? "Planner" : "Relative" }],
    functions: [{ name: "Reception", date: index ? "2027-05-03" : "2027-05-02", venues: ["Annex"] }],
  })),
};

it("keeps a malformed lookup editable, then retries without skipping review", async () => {
  const { click, lookup, post } = start();
  await toReview(click);
  const event = sameNameMatches.events[0];
  for (const patch of [
    { events: [{ ...event, functions: [{ name: "Reception", date: null }] }] },
    { people: [] },
    { events: [{ ...event, functions: [{ name: "Reception", date: "2027-02-30", venues: [] }] }] },
    { snapshot: "bad", people: [], events: [] },
  ]) {
    lookup.mockResolvedValueOnce(Response.json({ ...sameNameMatches, ...patch }));
    await click("Continue");
    expect(screen.getByRole("alert").textContent).toContain("Continue to try again");
    expect(screen.queryByText("Save event")).toBeNull();
    expect(screen.getByText("Demo Caller")).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  }
  await click("Edit Wedding, function 1");
  expect(field("Function").value).toBe("Wedding");
  change("Function", "Sangeet");
  await click("Done");
  lookup.mockResolvedValueOnce(Response.json(sameNameMatches));
  await click("Continue");
  expect(screen.getByText("Sangeet · Date unknown")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps the chosen namesake, event and update effects clear through Save", async () => {
  const { click, lookup, post } = start();
  change(bride, "Nila");
  change(paper, "0042/B");
  await toReview(click);
  await click("Edit budget");
  change("Customer budget (₹)", "0");
  change("Quoted amount (₹)", "100.05");
  change("Next step", "Call back");
  change("Event notes · Optional", "New notes");
  await click("Done");
  change("Private progress update · Optional", "Staff only");
  lookup.mockResolvedValueOnce(Response.json(sameNameMatches));
  await click("Continue");
  const radio = (name: RegExp) => screen.getByRole("radio", { name }) as HTMLInputElement;
  expect(radio(/Use Maya · aaaaaa1/).checked).toBe(false);
  fireEvent.click(radio(/Use Maya · aaaaaa2/));
  expect(radio(/Matched Maya · aaaaaa1 \(Relative\)/).checked).toBe(false);
  const target = radio(/Matched Maya · aaaaaa2 \(Planner\)/);
  fireEvent.click(target);
  expect(target.checked).toBe(true);
  function expectUpdate() {
    expect(screen.getByText(/paper form number you entered will appear in Progress updates/)).toBeTruthy();
    expect(screen.getByText(/We’ll use Maya · aaaaaa2. Saved contacts won’t be renamed/)).toBeTruthy();
    expect(screen.getByText("Existing event · Ref bbbbbb2")).toBeTruthy();
    expect(screen.getByText("Reception · 3 May 2027 · Annex")).toBeTruthy();
    expect(screen.getByText("Incoming functions")).toBeTruthy();
    expect(screen.getByText("Wedding · Date unknown")).toBeTruthy();
    expect(screen.getByText(/owner, primary contact, existing roles and original notes stay/)).toBeTruthy();
    expect(screen.getByText(/Incoming roles and notes go into history/)).toBeTruthy();
    expect(
      screen.getByText(/Budget \(₹0\), estimate \(₹100\.05\) and next step only fill empty fields/),
    ).toBeTruthy();
  }
  expectUpdate();
  fireEvent.click(button("Update existing event"));
  fireEvent.click(button("Save event"));
  expect((button("Save event") as HTMLButtonElement).disabled).toBe(true);
  expect(post).not.toHaveBeenCalled();
  expectUpdate();
  const selected = within(screen.getByRole("region", { name: "Event to update" }));
  expect(selected.getByText("Primary contact · Ravi")).toBeTruthy();
  expect(selected.queryByText(/Wedding/)).toBeNull();
  expect(screen.queryByText(/2 May 2027/)).toBeNull();
  expect(screen.getAllByRole("button", { name: /^Who should we contact/ })[0].textContent).toBe(
    "Maya · aaaaaa2",
  );
  await waitFor(() => expect((button("Save event") as HTMLButtonElement).disabled).toBe(false));
  post.mockResolvedValueOnce(Response.json({ kind: "invalid" }, { status: 400 }));
  await click("Save event");
  expect(screen.getByRole("alert").textContent).not.toMatch(/owner/i);
  expect(JSON.parse(post.mock.calls[0][1].body).progress_note).toBe("Staff only");
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    bride_name: "Nila",
    form_number: "0042/B",
    budget_paise: 0,
    estimate_paise: 10005,
    next_promise: "Call back",
    notes: "New notes",
  });
  expect(JSON.parse(post.mock.calls[0][1].body).match).toMatchObject({
    people: [{ kind: "existing", personId: sharedNumber[1].id }],
    event: { kind: "update", eventId: sameNameMatches.events[1].id },
  });
});

it("uses the saved name but keeps the incoming budget when creating a separate event", async () => {
  const { click, lookup, post } = start();
  change(bride, "Nila");
  change(paper, "0042/B");
  await toReview(click);
  await click("Edit budget");
  change("Customer budget (₹)", "1234.50");
  await click("Done");
  lookup.mockResolvedValueOnce(Response.json(sameNameMatches));
  await click("Continue");
  fireEvent.click(screen.getByRole("radio", { name: /Use Maya · aaaaaa1/ }));
  fireEvent.click(screen.getByRole("radio", { name: /Ref bbbbbb1/ }));
  await click("Create a separate event");
  expect(screen.getByText(/We’ll use Maya · aaaaaa1/)).toBeTruthy();
  expect(screen.queryByText(/only fill empty fields/)).toBeNull();
  expect(screen.queryByText(/Existing event/)).toBeNull();
  expect(screen.getAllByRole("button", { name: /^Who should we contact/ })[0].textContent).toBe(
    "Maya · aaaaaa1 · Primary",
  );
  expect(field("Event owner").value).toBe(staff.id);
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    bride_name: "Nila",
    form_number: "0042/B",
    budget_paise: 123450,
    match: { event: { kind: "create" }, people: [{ kind: "existing", personId: sharedNumber[0].id }] },
  });
});

it("keeps keyed roles, a shared phone and independent recipients through review and matching", async () => {
  const { click, post, lookup } = start();
  await toReview(click);
  await click("Edit contact");
  await click("+ Add contact");
  change("Full name", "Discarded", 1);
  change("Mobile number", "9888811111", 1);
  await click("Save");
  await click("Back");
  expect(screen.queryByText("Discarded")).toBeNull();
  await click("Edit contact");
  await click("+ Add contact");
  change("Full name", "Planner", 1);
  change("Mobile number", "123", 1);
  await click("Save");
  expect(screen.getByText(/Indian mobile/)).toBeTruthy();
  change("Mobile number", "09876543210", 1);
  change("Relationship or role", "Family", 1);
  change("What are they handling?", "Flowers", 1);
  await click("Save");
  await click("Edit Planner");
  await click("Make primary");
  await click("Save");
  await click("Done");
  expect(screen.getByText("Flowers")).toBeTruthy();
  await click("Continue");
  expect(screen.getAllByRole("button", { name: /^Who should we contact/ })[0].textContent).toBe(
    "Demo Caller",
  );
  await click("Who should we contact? Demo Caller");
  await click("+ Add contact");
  change("Full name", "Brother");
  change("Mobile number", "9888811615");
  await click("Save");
  await click("Done");
  expect(screen.getByText(/check all numbers again/)).toBeTruthy();
  await click("Continue");
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(screen.getAllByRole("button", { name: /^Who should we contact/ })[0].textContent).toBe("Brother");
  await click("Who should we contact? Brother");
  await click("Choose Demo Caller");
  await click("Done");
  post.mockResolvedValue(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  const command = JSON.parse(post.mock.calls[0][1].body);
  expect(command.contacts).toHaveLength(3);
  expect(command.contacts[0]).toMatchObject({
    is_primary: true,
    full_name: "Planner",
    phone: "+919876543210",
    relationship: "Family",
    responsibilities: "Flowers",
  });
  expect(command.contacts[1]).toMatchObject({
    is_primary: false,
    full_name: "Demo Caller",
    phone: "+919876543210",
  });
  expect(command.follow_ups[0].recipient_key).toBe(command.contacts[1].key);
});

it("keeps manual edits, retries just the missing page and freezes the selection for save replay", async () => {
  vi.stubGlobal("URL", {
    createObjectURL: () => "blob:test",
    revokeObjectURL: vi.fn(),
  });
  const { click, post, lookup, onSaved } = start();
  const form = crypto.randomUUID();
  const choose = (label: string) =>
    fireEvent.change(screen.getByLabelText("Choose photo"), {
      target: {
        files: [new File([label], label + ".png", { type: "image/png" })],
      },
    });
  post
    .mockResolvedValueOnce(Response.json({ draft_id: form }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockRejectedValueOnce(Error("timeout"))
    .mockResolvedValueOnce(Response.json({ event_id: id, replayed: true }));
  change("Full name", "Demo Caller");
  change("Mobile number", "98765 43210");
  await click("Scan a paper form");
  choose("front");
  await screen.findByText("Front uploaded");
  await click("Add back page");
  choose("back");
  await screen.findByText("Retry upload");
  await click("Enter details instead");
  expect(field("Full name").value).toBe("Demo Caller");
  change(bride, "Paper bride");
  change(paper, "001/A");
  await click("+ Add contact");
  change("Full name", "Paper planner", 1);
  change("Mobile number", "09876543210", 1);
  change("What are they handling?", "Flowers", 1);
  await click("Save");
  await click("Next");
  for (const name of ["Wedding", "Reception"]) {
    await click("Add function");
    change("Function", name);
    await click("Save function");
  }
  await click("Next");
  change("Customer budget (₹)", "120000");
  change("Quoted amount (₹)", "130000.05");
  change("Next step", "Share menu");
  await click("Review");
  change("Private progress update · Optional", "Check paper notes");
  await click("Review photos");
  await click("Retry upload");
  await screen.findByText("Continue to details");
  expect(screen.queryByText("Read both pages")).toBeNull();
  await click("Continue to details");
  await click("Edit inquiry");
  change(paper, "Discard");
  await click("Back");
  expect(screen.getByText("001/A")).toBeTruthy();
  await click("Edit inquiry");
  change(paper, "002/A");
  await click("Done");
  await click("Continue");
  await click("Save event");
  expect((button("Review photos").closest("fieldset") as HTMLFieldSetElement).disabled).toBe(true);
  await click("Retry save");
  expect(onSaved).toHaveBeenCalledWith(id);
  const submits = post.mock.calls.filter(([path]) => path === "/api/crm/events");
  expect(submits).toHaveLength(2);
  expect(submits[0][1].body).toEqual(submits[1][1].body);
  expect(JSON.parse(submits[0][1].body)).toMatchObject({
    functions: [{ name: "Wedding" }, { name: "Reception" }],
    bride_name: "Paper bride",
    form_number: "002/A",
    budget_paise: 12000000,
    estimate_paise: 13000005,
    next_promise: "Share menu",
    progress_note: "Check paper notes",
  });
  const checked = JSON.parse(lookup.mock.calls[0][1].body);
  expect(checked).toEqual(
    ["Demo Caller", "Paper planner"].map((full_name) => ({
      key: expect.any(String),
      full_name,
      phone: "+919876543210",
    })),
  );
  expect(JSON.parse(submits[0][1].body).contacts[1].responsibilities).toBe("Flowers");
  expect(JSON.parse(submits[0][1].body).photos).toEqual({
    draft_id: form,
    front: 1,
    back: 2,
  });
});

it("guards Save after photo review and replaces an unavailable draft without losing notes", async () => {
  vi.stubGlobal("URL", {
    createObjectURL: () => "blob:test",
    revokeObjectURL: vi.fn(),
  });
  const { click, router, post, onSaved } = start();
  const old = crypto.randomUUID();
  const fresh = crypto.randomUUID();
  post
    .mockResolvedValueOnce(Response.json({ draft_id: old }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ kind: "invalid", path: "photos.draft" }, { status: 400 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ draft_id: fresh }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Scan a paper form");
  fireEvent.change(screen.getByLabelText("Choose photo"), {
    target: {
      files: [new File(["front"], "front.png", { type: "image/png" })],
    },
  });
  await screen.findByText("Front uploaded");
  await click("Enter details instead");
  await toReview(click);
  await click("Continue");
  change("Note · Optional", "Keep me");
  await click("Review photos");
  await click("Retake");
  vi.spyOn(history, "forward").mockImplementation(() => {});
  act(() => {
    router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm" });
  });
  expect(screen.getByAltText("Front of form")).toBeTruthy();
  await click("Enter details instead");
  expect((button("Save event") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button("Save event"));
  expect(post).toHaveBeenCalledTimes(2);
  await waitFor(() => expect((button("Save event") as HTMLButtonElement).disabled).toBe(false));
  await click("Save event");
  await screen.findByText(/photo draft is no longer available/);
  await screen.findByText("Front uploaded");
  expect(field("Note · Optional").value).toBe("Keep me");
  await click("Save event");
  const commands = post.mock.calls
    .filter(([url]) => url === "/api/crm/events")
    .map(([, req]) => JSON.parse(req.body));
  expect(commands[0].photos).toEqual({ draft_id: old, front: 1 });
  expect(commands[1]).toEqual({
    ...commands[0],
    photos: { draft_id: fresh, front: 2 },
  });
  expect(onSaved).toHaveBeenCalledWith(id);
});

it("imports only clear answers once, then compares without overwriting clears, identities or the selected originals", async () => {
  vi.stubGlobal("URL", { createObjectURL: () => "blob:scan", revokeObjectURL: vi.fn() });
  const { click, post, lookup } = start();
  const photos = { draft_id: crypto.randomUUID(), front: 1, back: 2 };
  const cell = (raw: string) => ({ raw, side: "front", uncertain: false });
  const response = () =>
    Response.json({
      version: 1,
      photos,
      pages: { front: "read", back: "unreadable" },
      inquiry: {
        form_number: cell("024"),
        bride_name: cell("Sample Bride"),
        received_on: cell("2026-12-15"),
        channel: cell("call"),
        budget: cell("0"),
        estimate: cell("1?000"),
      },
      contacts: [
        { full_name: cell("Sample One"), phone: cell("9876502424"), responsibilities: cell("Menu") },
        { full_name: cell("Sample Two"), phone: cell("9876502425"), relationship: cell("Planner") },
      ],
      functions: [
        {
          name: cell("Lunch"),
          event_date: cell("2027-04-12"),
          start_time: cell("12:00"),
          guest_count: cell("0"),
          venues: cell("Blue House, Annex"),
          dj: cell("no"),
          kitchen: cell("yes"),
          valet: cell("unsure"),
          beach_setup: { ...cell("yes"), uncertain: true },
          stays: [{ guest_count: cell("0") }],
        },
        {
          name: cell("Dinner"),
          stay_requested: cell("yes"),
          stays: [
            {
              property: cell("Glass House"),
              guest_count: cell("8"),
              arrival_date: cell("2027-04-12"),
              arrival_time: cell("18:00"),
              departure_date: cell("2027-04-13"),
              departure_time: cell("09:30"),
              notes: cell("Family"),
            },
            { property: { ...cell("Blue House"), uncertain: true } },
            { property: cell("Annex"), guest_count: { ...cell("4"), uncertain: true } },
          ],
        },
      ],
      quotes: [],
      next_steps: [],
      progress: [],
    });
  let late!: (reply: Response) => void;
  post
    .mockResolvedValueOnce(Response.json({ draft_id: photos.draft_id, scan_available: true }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(new Response(null, { status: 504 }))
    .mockResolvedValueOnce(Response.json({ version: 2 }))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          late = resolve;
        }),
    )
    .mockImplementationOnce(response)
    .mockImplementationOnce(response)
    .mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  const choose = () =>
    fireEvent.change(screen.getByLabelText("Choose photo"), {
      target: { files: [new File(["demo"], "sample.png", { type: "image/png" })] },
    });
  await click("Scan a paper form");
  choose();
  await screen.findByText("Front uploaded");
  expect(screen.queryByText("Read both pages")).toBeNull();
  await click("Add back page");
  choose();
  await screen.findByText("Read both pages");
  await click("Read both pages");
  await screen.findByText(/took too long/);
  await click("Retry reading");
  await screen.findByText(/Couldn’t read both pages/);
  await click("Retry reading");
  await click("Cancel reading");
  await act(async () => late(response()));
  expect(screen.queryByText("Review the form")).toBeNull();
  await click("Read both pages");
  await screen.findByText(/Back page unreadable/);
  expect(screen.getByText(/1\?000/)).toBeTruthy();
  expect((button("Continue") as HTMLButtonElement).disabled).toBe(true);
  change("Primary contact", "1");
  await click("View both photos");
  await click("View back page");
  expect(screen.getByAltText("Back of form")).toBeTruthy();
  await click("Close");
  await click("Continue");
  expect(screen.getAllByLabelText(/form number/i)).toHaveLength(1);
  expect(screen.getAllByLabelText(/Bride’s name/)).toHaveLength(1);
  expect(field(paper).value).toBe("024");
  expect(field(bride).value).toBe("Sample Bride");
  change(paper, "");
  change(bride, "Corrected Bride");
  await click("Edit Sample One");
  change("Full name", "First corrected");
  await click("Save");
  await click("Next");
  await click("Edit Dinner, function 2");
  await click("Edit stay details");
  expect(screen.getAllByLabelText("Property")).toHaveLength(2);
  expect(field("Property").value).toBe("Glass House");
  expect(field("How many people?", 1).value).toBe("");
  change("Property", "Garden House");
  await click("Done");
  await act(async () => {
    fireEvent.click(button("Save changes"));
  });
  await click("Back");
  await click("Review photos");
  await click("Read both pages");
  await screen.findByText(/For comparison only/);
  await click("Return to details");
  expect(field(paper).value).toBe("");
  expect(field(bride).value).toBe("Corrected Bride");
  await click("Next");
  await click("Next");
  expect(field("Quoted amount (₹)").value).toBe("");
  expect(field("Customer budget (₹)").value).toBe("0");
  await click("Review");
  expect(lookup).not.toHaveBeenCalled();
  expect(post.mock.calls.some(([path]) => path === "/api/crm/events")).toBe(false);
  fireEvent.click(button("Continue"));
  await screen.findByText("Save event");
  expect(field("Reminder date").value).toBe("");
  expect(field("Time (IST)").value).toBe("");
  await click("Who should we contact? Sample Two · Primary");
  await click("Choose First corrected");
  await click("Done");
  change("Reminder date", "2027-05-02");
  change("Time (IST)", "10:45");
  await waitFor(() => expect((button("Save event") as HTMLButtonElement).disabled).toBe(false));
  await click("Save event");
  expect(lookup).toHaveBeenCalledTimes(1);
  const commands = post.mock.calls.filter(([path]) => path === "/api/crm/events");
  expect(commands).toHaveLength(1);
  const saved = JSON.parse(commands[0][1].body);
  expect(saved.photos).toEqual(photos);
  expect(saved).not.toHaveProperty("form_number");
  expect(saved.bride_name).toBe("Corrected Bride");
  expect(saved.contacts).toMatchObject([
    { full_name: "Sample Two", relationship: "Planner", is_primary: true },
    { full_name: "First corrected", responsibilities: "Menu", is_primary: false },
  ]);
  expect(saved.follow_ups[0].recipient_key).toBe(saved.contacts[1].key);
  expect(saved.functions.map((f: { name: string }) => f.name)).toEqual(["Lunch", "Dinner"]);
  expect(saved.functions[0]).toMatchObject({ guest_count: 0, event_date: "2027-04-12", start_time: "12:00" });
  expect(saved.functions[0].choices).toMatchObject({
    venues: ["Blue House", "Annex"],
    dj: "no",
    kitchen: "yes",
    valet: "unsure",
    beach_setup: null,
    stay_requested: null,
  });
  expect(saved.functions[0].stays).toMatchObject([{ guest_count: 0, property: null }]);
  expect(saved.functions[1].choices).toMatchObject({ venues: [], dj: null, stay_requested: "yes" });
  expect(saved.functions[1].stays).toMatchObject([
    {
      property: "Garden House",
      guest_count: 8,
      arrival_date: "2027-04-12",
      arrival_time: "18:00",
      departure_date: "2027-04-13",
      departure_time: "09:30",
      notes: "Family",
    },
    { property: "Annex", guest_count: null },
  ]);
  expect(saved.estimate_paise).toBeNull();
}, 15000);

async function scannedForm() {
  vi.stubGlobal("URL", { createObjectURL: () => "blob:scan", revokeObjectURL: vi.fn() });
  const ctx = start();
  const { post, click } = ctx;
  const photos = { draft_id: crypto.randomUUID(), front: 1, back: 2 };
  const cell = (raw: string) => ({ raw, side: "front", uncertain: false });
  const result = {
    version: 1,
    photos,
    pages: { front: "read", back: "read" },
    inquiry: {},
    contacts: [{ full_name: cell("Sample"), phone: cell("9876502424") }],
    functions: [{ name: cell("Lunch"), stays: [] }],
    quotes: [],
    progress: [],
    next_steps: [],
  };
  const put = () => new Response(null, { status: 204 });
  const choose = () =>
    fireEvent.change(screen.getByLabelText("Choose photo"), {
      target: { files: [new File(["test"], "sample.png", { type: "image/png" })] },
    });
  post
    .mockResolvedValueOnce(Response.json({ draft_id: photos.draft_id, scan_available: true }))
    .mockImplementationOnce(put)
    .mockImplementationOnce(put);
  await click("Scan a paper form");
  choose();
  await screen.findByText("Front uploaded");
  await click("Add back page");
  choose();
  await screen.findByText("Read both pages");
  return { ...ctx, cell, result, photos, choose, put };
}

it("requires a new comparison and match decision when staff replace imported originals", async () => {
  const { post, click, lookup, result, photos, choose, put } = await scannedForm();
  post.mockResolvedValueOnce(Response.json(result));
  await click("Read both pages");
  await click("Continue");
  expect(field("Date received").value).toBe("");
  expect((button("Next") as HTMLButtonElement).disabled).toBe(true);
  change("Date received", "2026-12-14");
  expect((button("Next") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("WhatsApp"));
  change(paper, "Correction");
  await click("Next");
  await click("Next");
  await click("Review");
  lookup.mockImplementation(() =>
    Response.json({
      snapshot: "b".repeat(64),
      people: [{ id, phone: "+919876502424", name: "Other" }],
      events: [],
    }),
  );
  async function match() {
    await click("Continue");
    fireEvent.click(await screen.findByText("Add Sample as a different person"));
    fireEvent.click(button("Create a separate event"));
    await screen.findByText("Save event");
  }
  await match();
  change("Reminder date", "2027-01-01");
  change("Time (IST)", "09:15");
  await click("Review photos");
  post.mockImplementationOnce(put);
  await click("Retake");
  choose();
  await screen.findByText("Read both pages");
  expect(screen.queryByText("View reading")).toBeNull();
  await click("Enter details instead");
  await screen.findByText(/original photos changed/);
  expect(screen.queryByText("Save event")).toBeNull();
  expect(screen.getByText("Correction")).toBeTruthy();
  expect((button("Continue") as HTMLButtonElement).disabled).toBe(true);
  await click("I checked the new photos");
  await match();
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(field("Time (IST)").value).toBe("09:15");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await waitFor(() => expect((button("Save event") as HTMLButtonElement).disabled).toBe(false));
  await click("Save event");
  expect(JSON.parse(post.mock.calls.at(-1)![1].body)).toMatchObject({
    photos: { ...photos, front: 3 },
    channel: "whatsapp",
    received_on: "2026-12-14",
    form_number: "Correction",
    match: { event: { kind: "create" } },
  });
}, 15000);

it("renews rejected uploads then offers manual paper fields after provider failures", async () => {
  const { post, click, put } = await scannedForm();
  const fresh = crypto.randomUUID();
  post
    .mockResolvedValueOnce(Response.json({ kind: "invalid" }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ draft_id: fresh, scan_available: true }))
    .mockImplementationOnce(put)
    .mockImplementationOnce(put);
  await click("Read both pages");
  await screen.findByText("Front uploaded · Back uploaded");
  for (const [status, message] of [
    [415, /doesn’t support/],
    [422, /Couldn’t read the form/],
    [503, /reader is unavailable/],
  ] as const) {
    post.mockResolvedValueOnce(new Response(null, { status }));
    await click(status === 415 ? "Read both pages" : "Retry reading");
    await screen.findByText(message);
    expect(JSON.parse(post.mock.calls.at(-1)![1].body)).toEqual({ draft_id: fresh, front: 3, back: 4 });
  }
  expect(post.mock.calls.some(([, req]) => req.method === "DELETE")).toBe(false);
  await click("Enter details instead");
  change(paper, "Manual");
  change(bride, "Sample");
  await click("Review photos");
  await click("Enter details instead");
  expect(field(paper).value).toBe("Manual");
  expect(field(bride).value).toBe("Sample");
});

it("identifies incomplete contacts and functions and distinguishes paper order from schedule order", async () => {
  const { post, click, cell, result } = await scannedForm();
  post.mockResolvedValueOnce(
    Response.json({
      ...result,
      inquiry: { channel: cell("call"), received_on: cell("2026-12-01") },
      contacts: [...result.contacts, { phone: cell("9876502426") }],
      functions: [
        { name: cell("Dinner"), event_date: cell("2027-01-02"), stays: [] },
        { name: cell("Dinner"), event_date: cell("2027-01-01"), stays: [] },
        { guest_count: cell("0"), stays: [] },
      ],
    }),
  );
  await click("Read both pages");
  expect(screen.getByText("Paper function 1")).toBeTruthy();
  change("Primary contact", "0");
  await click("Continue");
  expect(screen.getByText(/Edit each incomplete contact/)).toBeTruthy();
  await click("Edit Contact 2 · Name required");
  change("Full name", "Planner");
  await click("Save");
  await click("Next");
  expect(screen.getByText(/Edit each unnamed function/)).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Function name required" })).toBeTruthy();
  expect((button("Next") as HTMLButtonElement).disabled).toBe(true);
  await click("Edit function 3 · Name required");
  change("Function", "Breakfast");
  await click("Save changes");
  expect((button("Next") as HTMLButtonElement).disabled).toBe(false);
});

it("keeps the budget on phone Back from quote details and submits the selected package", async () => {
  const { click, post, router } = start();
  await toReview(click);
  await click("Edit budget");
  change("Customer budget (₹)", "120");
  change("Quoted amount (₹)", "100");
  await click("+ Add option");
  change("Option name", "Discard");
  act(() => { expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false); });
  expect(screen.queryByRole("dialog", {name:"Quote option"})).toBeNull();
  expect(field("Customer budget (₹)").value).toBe("120");
  await click("+ Add option");
  const nested = within(screen.getByRole("dialog", {name:"Quote option"}));
  change("Option name", "Dinner");
  fireEvent.change(nested.getByLabelText("Quoted amount (₹)"), { target: {value:"110.05"} });
  fireEvent.click(nested.getByText("Done"));
  await click("Make Dinner current");
  await click("Done");
  await click("Continue");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  const command = JSON.parse(post.mock.calls[0][1].body);
  expect(command.quotes.options.map((item: {name:string}) => item.name)).toEqual(["Original estimate", "Dinner"]);
  expect(command.quotes.current_option_id).toBe(command.quotes.options[1].option_id);
  expect(command.estimate_paise).toBe(11005);
  expect(command.budget_paise).toBe(12000);
  expect(command).not.toHaveProperty("estimateOptionId");
});

it("only adds checked paper options and keeps corrections, revisions and the original estimate separate", async () => {
  const { post, click, result, photos, cell } = await scannedForm();
  const reading = {
    ...result,
    inquiry: {
      received_on: cell("2026-12-14"),
      channel: cell("call"),
      estimate: cell("90"),
    },
    quotes: [
      {
        name: cell("Lunch"),
        amount: cell("120.50"),
        gst: cell("GST included"),
        inclusions: cell("Coffee"),
        deposit: cell("1?"),
        extras: cell("Tea 20"),
      },
      { name: cell("Dinner"), amount: cell("95"), revision: cell("1?0") },
    ],
  };
  post.mockResolvedValueOnce(Response.json(reading));
  await click("Read both pages");
  await click("Continue");
  await click("Next");
  await click("Next");
  const price = () =>
    within(screen.getByRole("dialog", { name: "Quote option" })).getByLabelText(
      "Quoted amount (₹)",
    ) as HTMLInputElement;
  await click("Review paper option 2 · Dinner");
  expect(price().value).toBe("");
  await click("Cancel");
  expect(field("Quoted amount (₹)").value).toBe("90");
  await click("Review paper option 1 · Lunch");
  expect(price().value).toBe("120.50");
  expect(field("GST").value).toBe("included");
  fireEvent.change(price(), { target: { value: "115.75" } });
  await click("Done");
  await click("Review photos");
  post.mockResolvedValueOnce(Response.json({ ...reading, quotes: [{ amount: cell("80") }] }));
  await click("Read both pages");
  await click("Return to details");
  expect(screen.queryByText(/Review paper option 1/)).toBeNull();
  expect(screen.getByText(/Lunch · ₹115.75/)).toBeTruthy();
  await click("Review");
  fireEvent.click(button("Continue"));
  await screen.findByText("Save event");
  change("Reminder date", "2027-01-01");
  change("Time (IST)", "10:00");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await waitFor(() => expect((button("Save event") as HTMLButtonElement).disabled).toBe(false));
  await click("Save event");
  const command = JSON.parse(post.mock.calls.at(-1)![1].body);
  expect(command.photos).toEqual(photos);
  expect(command.estimate_paise).toBe(9000);
  expect(command.quotes.options).toMatchObject([
    { name: "Original estimate", amount_paise: 9000 },
    {
      name: "Lunch",
      amount_paise: 11575,
      gst: "included",
      inclusions: "Coffee",
      deposit_paise: null,
      extras: [],
    },
  ]);
  expect(command.quotes.current_option_id).toBe(command.quotes.options[0].option_id);
}, 15000);
