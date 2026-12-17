// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PROGRESS_LIMIT } from "../../../utils/lib/crm/contracts";
import { listActiveStaff, findSubmission } from "../../../utils/lib/crm/reads";
import { ModalVisibility } from "../ui/feedback";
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
function source(name = "Phone call") {
  fireEvent.click(screen.getByRole("combobox", { name: "Inquiry source" }));
  fireEvent.click(screen.getByRole("option", { name }));
}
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
  const page = (visible: boolean) => (
    <ModalVisibility.Provider value={visible}>
      <Intake {...props} />
    </ModalVisibility.Provider>
  );
  const view = render(page(true));
  return {
    ...props,
    user,
    session,
    post,
    lookup,
    setVisible: (visible: boolean) => {
      // PrivateTree detaches the form during verification, losing focus without firing blur.
      if (visible) document.body.append(view.container);
      else view.container.remove();
      view.rerender(page(visible));
    },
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
async function toBudget(click: (name: string) => Promise<void>) {
  change("Full name", "Demo Caller");
  change("Mobile number", "98765 43210");
  source();
  await click("Next");
  await click("Add function");
  change("Function", "Wedding");
  change("Guests", "0");
  await click("Save function");
  await click("Next");
}
async function toReview(click: (name: string) => Promise<void>) {
  await toBudget(click);
  await click("Review");
}
const bride = "Bride’s name · If different";
const paper = /form number/i;
const privateUpdate = "Private progress update · Optional";
const ending = "\nFINAL LINE: DO NOT INCLUDE ALCOHOL.";
const fullUpdate = "a".repeat(PROGRESS_LIMIT - ending.length) + ending;

it("keeps a long private paste through section edits and requires correction before matching", async () => {
  const { click, user, lookup, post, onSaved } = start();
  await toReview(click);
  const extra = "Check timing\n".repeat(12);
  const draft = extra + fullUpdate;
  await user.click(field(privateUpdate));
  await user.paste(draft);
  expect(field(privateUpdate).value).toBe(draft);
  expect(field(privateUpdate).getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole("textbox", { description: /2,156 of 2,000 characters.*Remove 156/ })).toBe(
    field(privateUpdate),
  );
  expect(screen.getByRole("textbox", { description: /Only staff.*name and the time/ })).toBe(
    field(privateUpdate),
  );
  expect(screen.getByText(/over the 2,000-character limit/i).getAttribute("role")).toBe("status");
  expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  fireEvent.submit(field(privateUpdate).form!);
  await click("Back");
  await click("Review");
  expect(field(privateUpdate).value).toBe(draft);
  await click("Edit inquiry");
  change(bride, "Cancelled");
  await click("Back");
  await click("Edit budget");
  change("Event notes · Optional", "Separate event notes");
  await click("Done");
  expect(document.activeElement).toBe(button("Edit budget"));
  expect(screen.queryByText("Cancelled")).toBeNull();
  expect(field(privateUpdate).value).toBe(draft);
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  onTestFinished(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });
  screen.getByRole("button", { name: "Shorten private update", description: /Remove 156/ }).focus();
  await user.keyboard("{Enter}");
  const input = field(privateUpdate);
  expect(document.activeElement).toBe(input);
  const group = scroll.mock.contexts.at(-1) as HTMLElement;
  expect(group.contains(input)).toBe(true);
  expect(group.textContent).toContain("Remove 156");
  expect(scroll).toHaveBeenCalledWith({ block: "start" });
  expect(lookup).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();

  input.setSelectionRange(0, extra.length);
  await user.keyboard("{Backspace}");
  expect(input.value).toBe(fullUpdate);
  expect(input.getAttribute("aria-invalid")).not.toBe("true");
  expect(screen.getByRole("textbox", { description: /2,000 of 2,000 characters/ })).toBe(input);
  expect(screen.getByText(/within the character limit/i).getAttribute("role")).toBe("status");
  await user.tab();
  expect(document.activeElement).toBe(button("Continue"));
  expect(screen.queryByText(/within the character limit/i)).toBeNull();
  await click("Continue");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  expect(lookup).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledOnce();
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    progress_note: fullUpdate,
    notes: "Separate event notes",
  });
  expect(onSaved).toHaveBeenCalledWith(id);
});

it("counts typed line breaks and emoji at the boundary and lets staff clear an optional update", async () => {
  const { click, user, lookup, post } = start();
  await toReview(click);
  const input = field(privateUpdate);
  expect(screen.getByRole("textbox", { description: /0 of 2,000 characters/ })).toBe(input);
  const prefix = "a".repeat(PROGRESS_LIMIT - 3);
  await user.click(input);
  await user.paste(prefix + "💬");
  await user.keyboard("{Enter}");
  expect(input.value).toBe(prefix + "💬\n");
  expect(button("Continue").hasAttribute("disabled")).toBe(false);
  await user.keyboard("!");
  expect(input.value).toBe(prefix + "💬\n!");
  expect(screen.getByRole("textbox", { description: /2,001 of 2,000 characters.*Remove 1/ })).toBe(input);
  await user.keyboard("{Backspace}{Enter}");
  expect(input.value).toBe(prefix + "💬\n\n");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  await user.clear(input);
  await user.paste(" \n\t");
  await click("Continue");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  expect(lookup).toHaveBeenCalledOnce();
  expect(JSON.parse(post.mock.calls[0][1].body)).not.toHaveProperty("progress_note");
});

it("reviews inquiry text in saved sections, cancels and clears it independently", async () => {
  const { click, post, router } = start();
  expect(screen.getAllByLabelText(bride)).toHaveLength(1);
  expect(screen.queryByLabelText(paper)).toBeNull();
  change(bride, "  மீரா  ");
  await toReview(click);
  const checkSections = () => {
    expect(screen.getByText("மீரா").closest("section")?.textContent).toContain("Contacts · 1");
    expect(screen.queryByText(paper)).toBeNull();
  };
  checkSections();
  await click("Edit inquiry");
  expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Inquiry source" }));
  expect(screen.queryByLabelText("Full name")).toBeNull();
  expect(screen.getAllByLabelText(bride)).toHaveLength(1);
  expect(screen.queryByLabelText(paper)).toBeNull();
  change(bride, "Discard me");
  act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
  });
  checkSections();
  expect(document.activeElement).toBe(button("Edit inquiry"));
  await click("Edit contact");
  expect(screen.getAllByLabelText(bride)).toHaveLength(1);
  expect(screen.queryByLabelText(paper)).toBeNull();
  change(bride, "New bride");
  await click("Done");
  expect(document.activeElement).toBe(button("Edit contact"));
  expect(screen.getByText("New bride")).toBeTruthy();
  await click("Edit contact");
  change(bride, "  ");
  await click("Done");
  expect(screen.queryByText("Bride")).toBeNull();
  await click("Edit inquiry");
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
  source();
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
  change(privateUpdate, fullUpdate + "!");
  expect(screen.getByRole("alert").textContent).toContain("Couldn’t check");
  expect(screen.getByRole("alert").textContent).not.toContain("Continue");
  change(privateUpdate, "");
  expect(screen.getByRole("alert").textContent).toContain("Continue to try again");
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

it("reveals the new follow-up and puts its fields before Save in keyboard order", async () => {
  const { click, user, post } = start();
  await toReview(click);
  await click("Continue");
  const scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll;
  onTestFinished(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  const add = button("+ Add another follow-up");
  add.focus();
  await user.keyboard("{Enter}");
  const second = screen.getByRole("region", { name: "Follow-up 2" });
  const recipient = within(second).getByRole("button", { name: /^Who should we contact/ });
  expect(document.activeElement).toBe(within(second).getByRole("heading", { name: "Follow-up 2" }));
  expect(scroll.mock.contexts).toEqual([second]);
  expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
  await user.keyboard("{Enter}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.tab();
  expect(document.activeElement).toBe(recipient);
  await user.tab();
  expect(document.activeElement).toBe(field("Who will follow up?", 1));
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(recipient);

  // A tap doesn't necessarily focus the button before the picker opens.
  add.focus();
  fireEvent.click(recipient);
  await click("Back");
  expect(document.activeElement).toBe(recipient);
  await click("Remove follow-up 2");
  expect(document.activeElement).toBe(button("Who should we contact? Demo Caller · Primary"));
  await click("+ Add another follow-up");
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Follow-up 2" }));
  const kept = screen.getAllByRole("button", { name: /^Who should we contact/ })[1];
  await click("Remove follow-up 1");
  expect(document.activeElement).toBe(kept);
  expect(screen.queryByText(/Remove follow-up/)).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

// Some touch browsers deliver two single clicks, even when the target moves.
function tap(target: HTMLElement, time: number, y: number) {
  const event = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    detail: 1,
    clientX: 195,
    clientY: y,
  });
  Object.defineProperties(event, { pointerType: { value: "touch" }, timeStamp: { value: time } });
  fireEvent(target, event);
}

it("does not apply a double-click to another reminder after the list moves", async () => {
  const { click, user, post } = start();
  await toReview(click);
  await click("Continue");
  const add = button("+ Add another follow-up");
  await user.dblClick(add);
  expect(screen.getAllByRole("region", { name: /^Follow-up / })).toHaveLength(2);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Follow-up 2" }));
  change("Note · Optional", "Keep this assignment", 1);
  await click("+ Add another follow-up");
  fireEvent.click(button("Remove follow-up 3"), { detail: 1 });
  fireEvent.click(button("Remove follow-up 2"), { detail: 2 });
  expect(field("Note · Optional", 1).value).toBe("Keep this assignment");
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Follow-up 2" }));

  tap(add, 1000, 697);
  tap(add, 1100, 700);
  expect(screen.getAllByRole("region", { name: /^Follow-up / })).toHaveLength(3);
  tap(button("Remove follow-up 3"), 1200, 642);
  tap(button("Remove follow-up 2"), 1300, 642);
  expect(field("Note · Optional", 1).value).toBe("Keep this assignment");
  tap(button("Remove follow-up 2"), 1650, 642);
  expect(screen.queryByText(/Remove follow-up/)).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it("blocks a second press on Save when the footer moves over Add, but allows keyboard save", async () => {
  const { click, post, user } = start();
  await toReview(click);
  await click("Continue");
  const save = button("Save event");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  field("Note · Optional").focus();
  const point = { clientX: 195, clientY: 813 };
  fireEvent.click(button("+ Add another follow-up"), { ...point, detail: 1 });
  expect(fireEvent.mouseDown(save, { ...point, detail: 2 })).toBe(false);
  await act(async () => {
    fireEvent.click(save, { ...point, detail: 2 });
  });
  expect(post).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Follow-up 2" }));

  save.focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
});

it("protects the survivor’s date from a repeat tap without delaying intentional edits", async () => {
  const { click } = start();
  await toReview(click);
  await click("Continue");
  await click("+ Add another follow-up");
  await click("+ Add another follow-up");
  fireEvent.click(field("Today", 2));
  const chosen = field("Reminder date", 2).value;
  tap(button("Remove follow-up 2"), 1000, 436);
  tap(field("Tomorrow", 1), 1300, 439);
  expect(field("Reminder date", 1).value).toBe(chosen);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Follow-up 2" }));

  tap(field("Send quote", 1), 1350, 350);
  expect(field("Send quote", 1).checked).toBe(true);
  tap(field("Tomorrow", 1), 1600, 436);
  expect(field("Reminder date", 1).value).not.toBe(chosen);
});

it("keeps the next or previous reminder and its explicit assignment through removal and review", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-17T08:00:00Z"));
  const { click, post } = start();
  await toReview(click);
  await click("Edit contact");
  await click("+ Add contact");
  change("Full name", "Planner", 1);
  change("Mobile number", "9888811111", 1);
  await click("Save");
  await click("Done");
  await click("Continue");
  await click("Who should we contact? Demo Caller · Primary");
  await click("Choose Planner");
  await click("Done");
  change("Who will follow up?", other.id);
  fireEvent.click(field("Send quote"));
  fireEvent.click(field("Today"));
  change("Time (IST)", "14:20");
  change("Note · Optional", "Menu");
  await click("+ Add another follow-up");
  change("Note · Optional", "Remove me", 1);
  await click("+ Add another follow-up");
  const third = screen.getByRole("region", { name: "Follow-up 3" });
  expect(field("Who will follow up?", 2).value).toBe(staff.id);
  expect(field("Reminder date", 2).value).toBe("2026-12-18");
  expect(field("Time (IST)", 2).value).toBe("10:00");
  change("Note · Optional", "Confirm time", 2);
  await click("Remove follow-up 2");
  expect(document.activeElement).toBe(within(third).getByRole("heading", { name: "Follow-up 2" }));
  await click("+ Add another follow-up");
  await click("Remove follow-up 3");
  expect(document.activeElement).toBe(within(third).getByRole("heading", { name: "Follow-up 2" }));
  await click("Back");
  await click("Edit contact");
  await click("Edit Planner");
  await click("Make primary");
  await click("Save");
  await click("Done");
  await click("Continue");
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Plan follow-up" }));
  expect(post).not.toHaveBeenCalled();
  post.mockResolvedValue(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  expect(post).toHaveBeenCalledOnce();
  const { contacts, follow_ups } = JSON.parse(post.mock.calls[0][1].body);
  expect(contacts[0]).toMatchObject({ full_name: "Planner", is_primary: true });
  expect(contacts[1].full_name).toBe("Demo Caller");
  expect(follow_ups).toEqual([
    {
      recipient_key: contacts[0].key,
      assignee_staff_id: other.id,
      action: "send_quote",
      due_at: "2026-12-17T14:20:00+05:30",
      note: "Menu",
    },
    {
      recipient_key: contacts[1].key,
      assignee_staff_id: staff.id,
      action: "call",
      due_at: "2026-12-18T10:00:00+05:30",
      note: "Confirm time",
    },
  ]);
});

it("discards one edit, applies the next, appends reminders and replays identical bytes after a lost response", async () => {
  const { click, post, onSaved, lookup } = start();
  await toReview(click);
  await click("Edit progress update");
  change("Private progress update · Optional", "  Team handoff  ");
  await click("Done");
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
  await toBudget(click);
  change("Quoted amount (₹)", "945");
  await click("₹945 · Quote details");
  await click("Done");
  await click("Review");
  await click("Continue");
  change("Note · Optional", "Call tomorrow");
  post.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
  await click("Save event");
  expect(screen.getByRole("alert").textContent).toContain("changed");
  change(privateUpdate, fullUpdate + "!");
  expect(screen.getByRole("alert").textContent).toContain("changed");
  expect(screen.getByRole("alert").textContent).not.toContain("Continue");
  fireEvent.submit(field(privateUpdate).form!);
  await click("Shorten private update");
  expect(lookup).toHaveBeenCalledOnce();
  expect(JSON.parse(post.mock.calls[0][1].body).quotes.options[0].amount_paise).toBe(94500);
  await click("Edit budget");
  await click("Remove option, row 1, Original estimate, ₹945");
  await click("Confirm removal");
  await click("Done");
  expect(field(privateUpdate).value).toBe(fullUpdate + "!");
  await click("Shorten private update");
  change(privateUpdate, fullUpdate);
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
  expect(payload).toMatchObject({
    bride_name: "Ira",
    estimate_paise: null,
    progress_note: fullUpdate,
  });
  expect(payload).not.toHaveProperty("quotes");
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
  source();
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
  await click("Edit progress update");
  change("Private progress update · Optional", "Ask about timing");
  await click("Done");
  await click("Edit budget");
  change("Event notes · Optional", "Separate description");
  await click("Done");
  expect(screen.getByText("Ask about timing")).toBeTruthy();
  expect(field(privateUpdate).value).toBe("Ask about timing");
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
  source();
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
    expect(screen.queryByLabelText(/Schedule notes/)).toBeNull();
    await click("Save function");
  }
  const names = () => screen.getAllByRole("listitem").map((item) => item.querySelector("h3")?.textContent);
  expect(names()).toEqual(["Haldi", "Sangeet", "Wedding"]);
  await click("Next");
  change("Customer budget (₹)", "300000");
  change("Quoted amount (₹)", "3,25,000.05");
  change("Next step", "Share options");
  await click("Review");
  await click("Edit progress update");
  change("Private progress update · Optional", "Confirm timings");
  await click("Done");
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
      expect.objectContaining({ name: "Haldi", guest_count: 60, notes: null }),
      expect.objectContaining({ name: "Wedding", guest_count: 120, notes: null }),
      expect.objectContaining({ name: "Sangeet", guest_count: 110, notes: null }),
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
  await toReview(click);
  await click("Edit budget");
  change("Customer budget (₹)", "0");
  change("Quoted amount (₹)", "100.05");
  change("Next step", "Call back");
  change("Event notes · Optional", "New notes");
  await click("Done");
  await click("Edit progress update");
  change("Private progress update · Optional", "Staff only");
  await click("Done");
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
    expect(screen.getByText(/bride’s name you entered will appear in Progress updates/)).toBeTruthy();
    expect(screen.queryByText(paper)).toBeNull();
    expect(screen.getByText(/We’ll use Maya · aaaaaa2. Saved contacts won’t be renamed/)).toBeTruthy();
    expect(screen.getByText("Existing event · Ref bbbbbb2")).toBeTruthy();
    expect(screen.getByText("Reception · 3 May 2027 · Annex")).toBeTruthy();
    expect(screen.getByText("Incoming functions")).toBeTruthy();
    expect(screen.getByText("Wedding · Date unknown")).toBeTruthy();
    expect(screen.getByText(/owner, primary contact, existing roles and original notes stay/)).toBeTruthy();
    expect(screen.getByText(/incoming event notes under “Inquiry added” in Progress updates/)).toBeTruthy();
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
  fireEvent.click(field("Relationship or role", 1));
  fireEvent.click(screen.getByRole("option", { name: "Other" }));
  change("Other role", "Family");
  expect(screen.queryByLabelText("What are they handling?")).toBeNull();
  await click("Save");
  await click("Edit Planner");
  await click("Make primary");
  await click("Save");
  await click("Done");
  expect(screen.getByText(/Family ·/)).toBeTruthy();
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
  change(privateUpdate, fullUpdate + "!");
  expect(screen.getByRole("alert").textContent).not.toContain("Continue");
  change(privateUpdate, "");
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
  });
  expect(command.contacts[1]).toMatchObject({
    is_primary: false,
    full_name: "Demo Caller",
    phone: "+919876543210",
  });
  expect(command.follow_ups[0].recipient_key).toBe(command.contacts[1].key);
});

it("saves only the confirmed Back with manual details after an unreadable Front", async () => {
  vi.stubGlobal("URL", { createObjectURL: () => "blob:test", revokeObjectURL: vi.fn() });
  const { click, post, onSaved } = start();
  const fresh = crypto.randomUUID();
  const back = new File(["back"], "back.png", { type: "image/png" });
  let finishDelete!: () => void;
  const deleting = new Promise<Response>((resolve) => {
    finishDelete = () => resolve(new Response(null, { status: 204 }));
  });
  post
    .mockResolvedValueOnce(Response.json({ draft_id: crypto.randomUUID() }))
    .mockResolvedValueOnce(Response.json({ kind: "invalid", path: "image" }, { status: 400 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockReturnValueOnce(deleting)
    .mockResolvedValueOnce(Response.json({ draft_id: fresh }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Scan a paper form");
  fireEvent.change(screen.getByLabelText("Choose photo"), {
    target: { files: [new File(["text"], "corrupt.png", { type: "image/png" })] },
  });
  await screen.findByText("Front needs replacing");
  await click("Add back page");
  fireEvent.change(screen.getByLabelText("Choose photo"), { target: { files: [back] } });
  await screen.findByText("Front needs replacing · Back uploaded");
  await click("Enter details instead");
  expect(screen.queryByLabelText(paper)).toBeNull();
  await toReview(click);
  expect(screen.getByText("Front needs replacing · Back uploaded")).toBeTruthy();
  // Move past the temporary double-tap guard so only unresolved photos block Save.
  vi.useFakeTimers();
  await act(async () => {
    fireEvent.click(button("Continue"));
  });
  act(() => {
    vi.advanceTimersByTime(500);
  });
  vi.useRealTimers();
  change("Note · Optional", "Keep the back");
  expect((button("Save event") as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Check your photos before saving.")).toBeTruthy();
  await click("Review photos");
  expect(screen.queryByText("Retry upload")).toBeNull();
  await click("Keep only the back photo…");
  await click("Keep back only");
  expect(button("Keep back only").getAttribute("aria-busy")).toBe("true");
  expect(button("Discard photos").getAttribute("aria-busy")).not.toBe("true");
  expect((button("Discard photos") as HTMLButtonElement).disabled).toBe(true);
  await act(async () => finishDelete());
  await screen.findByText("Back uploaded");
  expect(field("Note · Optional").value).toBe("Keep the back");
  await waitFor(() => expect((button("Save event") as HTMLButtonElement).disabled).toBe(false));
  await click("Save event");
  expect(onSaved).toHaveBeenCalledWith(id);
  expect(post.mock.calls[3][1].method).toBe("DELETE");
  expect(post.mock.calls[5][1].body).toBe(back);
  const submits = post.mock.calls.filter(([url]) => url === "/api/crm/events");
  expect(submits).toHaveLength(1);
  const command = JSON.parse(submits[0][1].body);
  expect(command).not.toHaveProperty("form_number");
  expect(command.photos).toEqual({ draft_id: fresh, back: 3 });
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
  source();
  await click("Scan a paper form");
  choose("front");
  await screen.findByText("Front uploaded");
  await click("Add back page");
  choose("back");
  await screen.findByText("Retry upload");
  await click("Enter details instead");
  expect(field("Full name").value).toBe("Demo Caller");
  change(bride, "Paper bride");
  await click("+ Add contact");
  change("Full name", "Paper planner", 1);
  await click("View both photos");
  await click("View back page");
  expect(screen.getByAltText("Back of form")).toBeTruthy();
  await click("Close");
  expect(field("Full name", 1).value).toBe("Paper planner");
  change("Mobile number", "09876543210", 1);
  fireEvent.click(field("Relationship or role", 1));
  fireEvent.click(screen.getByRole("option", { name: "Other" }));
  change("Other role", "Florist");
  await click("Save");
  await click("Next");
  for (const name of ["Wedding", "Reception"]) {
    await click("Add function");
    change("Function", name);
    await click("View both photos");
    expect(screen.getByAltText("Front of form")).toBeTruthy();
    await click("Close");
    expect(field("Function").value).toBe(name);
    await click("Save function");
  }
  await click("Next");
  change("Customer budget (₹)", "120000");
  change("Quoted amount (₹)", "130000.05");
  change("Next step", "Share menu");
  await click("Review");
  await click("Edit progress update");
  change("Private progress update · Optional", "Check paper notes");
  await click("Done");
  const longUpdate = "x".repeat(PROGRESS_LIMIT) + "Check paper notes";
  change(privateUpdate, longUpdate);
  await click("Review photos");
  await click("Retry upload");
  await screen.findByText("Continue to details");
  expect(screen.queryByText("Read both pages")).toBeNull();
  await click("Continue to details");
  await click("Edit inquiry");
  change(bride, "Discard");
  await click("Back");
  expect(screen.getByText("Paper bride")).toBeTruthy();
  await click("Edit inquiry");
  change(bride, "Corrected bride");
  await click("Done");
  expect(field(privateUpdate).value).toBe(longUpdate);
  await click("Shorten private update");
  change(privateUpdate, "Check paper notes");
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
    bride_name: "Corrected bride",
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
  expect(JSON.parse(submits[0][1].body).contacts[1].relationship).toBe("Florist");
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
        notes: cell("Event instructions"),
      },
      contacts: [
        { full_name: cell("Sample One"), phone: cell("9876502424"), relationship: cell("Sibling") },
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
          notes: cell("Dinner instructions"),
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
  expect(screen.getByText(/Event instructions/)).toBeTruthy();
  expect(screen.queryByText(/Schedule notes|Dinner instructions/)).toBeNull();
  expect((button("Continue") as HTMLButtonElement).disabled).toBe(true);
  change("Primary contact", "1");
  await click("View both photos");
  await click("View back page");
  expect(screen.getByAltText("Back of form")).toBeTruthy();
  await click("Close");
  await click("Continue");
  await click("Edit inquiry");
  expect(screen.queryByLabelText(paper)).toBeNull();
  expect(screen.getAllByLabelText(/Bride’s name/)).toHaveLength(1);
  expect(screen.queryByText("024")).toBeNull();
  expect(field(bride).value).toBe("Sample Bride");
  change(bride, "Corrected Bride");
  await click("Done");
  await click("Edit contact");
  await click("Edit Sample One");
  change("Full name", "First corrected");
  await click("Save");
  await click("Done");
  await click("Edit Dinner, function 2");
  await click("Edit stay details");
  expect(screen.getAllByLabelText("Property")).toHaveLength(2);
  expect(field("Property").value).toBe("Glass House");
  expect(field("How many people?", 1).value).toBe("");
  change("Property", "Garden House");
  fireEvent.click(within(screen.getByRole("dialog", { name: "Overnight stay" })).getByText("Done"));
  await act(async () => {
    fireEvent.click(button("Done"));
  });
  await click("Review photos");
  await click("Read both pages");
  await screen.findByText(/For comparison only/);
  await click("Return to details");
  await click("Edit inquiry");
  expect(field(bride).value).toBe("Corrected Bride");
  await click("Done");
  await click("Edit budget");
  expect(field("Quoted amount (₹)").value).toBe("");
  expect(field("Customer budget (₹)").value).toBe("0");
  await click("Done");
  confirmPaper();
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
  expect(saved.notes).toBe("Event instructions");
  expect(saved.functions[1].notes).toBeNull();
  for (const contact of saved.contacts) expect(contact).not.toHaveProperty("responsibilities");
  expect(saved.contacts).toMatchObject([
    { full_name: "Sample Two", relationship: "Planner", is_primary: true },
    { full_name: "First corrected", relationship: "Sibling", is_primary: false },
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

it("corrects contacts before an unknown inquiry date and closes the original first on phone Back", async () => {
  const { click, router, post, result, lookup } = await scannedForm();
  post.mockResolvedValueOnce(Response.json(result));
  await click("Read both pages");
  await click("Continue");
  await click("Edit contact");
  change("Full name", "Unfinished");
  await click("View both photos");
  await click("View back page");
  const back = () =>
    act(() => {
      expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
    });
  back();
  expect(screen.queryByAltText("Back of form")).toBeNull();
  expect(field("Full name").value).toBe("Unfinished");
  back();
  expect(screen.queryByText("Unfinished")).toBeNull();
  await click("Edit contact");
  expect(field("Full name").value).toBe("Sample");
  change("Mobile number", "9876502425");
  await click("Done");
  expect(screen.getByText(/9876502425/)).toBeTruthy();
  confirmPaper();
  expect(button("Continue").hasAttribute("disabled")).toBe(true);
  await click("Edit inquiry");
  expect(field("Date received").required).toBe(true);
  expect(button("Done").hasAttribute("disabled")).toBe(true);
  expect(lookup).not.toHaveBeenCalled();
});

it("can replace discarded originals without importing over corrected details", async () => {
  const { click, post, result, choose, put, cell } = await scannedForm();
  post.mockResolvedValueOnce(Response.json(result));
  await click("Read both pages");
  await click("Continue");
  await click("Edit inquiry");
  change("Date received", "2026-12-14");
  source();
  change(bride, "Corrected bride");
  await click("Done");
  await click("Review photos");
  await click("Discard");
  post.mockImplementationOnce(put);
  await click("Discard photos");
  await screen.findByText("Continue without photos");
  await click("Add photos");
  const photos = { draft_id: crypto.randomUUID(), front: 3, back: 4 };
  post
    .mockResolvedValueOnce(Response.json({ draft_id: photos.draft_id, scan_available: true }))
    .mockImplementationOnce(put)
    .mockImplementationOnce(put)
    .mockResolvedValueOnce(Response.json({ ...result, photos, inquiry: { bride_name: cell("New") } }));
  choose();
  await screen.findByText("Front uploaded");
  await click("Add back page");
  choose();
  await screen.findByText("Read both pages");
  await click("Read both pages");
  await screen.findByText(/For comparison only/);
  await click("Return to details");
  expect(screen.getByText("Corrected bride")).toBeTruthy();
  expect(screen.queryByText("New")).toBeNull();
  confirmPaper();
  expect(button("Continue").hasAttribute("disabled")).toBe(true);
  await click("I checked the new photos");
  expect(button("Continue").hasAttribute("disabled")).toBe(false);
  expect(post.mock.calls.some(([url]) => url === "/api/crm/events")).toBe(false);
});

it("keeps unsaved stay edits accessible after a staff check with a photo open", async () => {
  const { click, post, result, cell, setVisible } = await scannedForm();
  post.mockResolvedValueOnce(Response.json({
    ...result,
    functions: [{ name: cell("Lunch"), stay_requested: cell("yes"), stays: [{ property: cell("Annex") }] }],
  }));
  await click("Read both pages");
  await click("Continue");
  await click("Edit Lunch, function 1");
  await click("Edit stay details");
  change("Property", "Garden");
  await click("View both photos");
  expect(screen.getByAltText("Front of form")).toBeTruthy();
  setVisible(false);
  setVisible(true);
  expect(screen.queryByAltText("Front of form")).toBeNull();
  expect(field("Property").value).toBe("Garden");
  await click("View both photos");
  await click("View back page");
  await click("Close");
  expect(field("Property").value).toBe("Garden");
});

it("withholds reading after a rejected retake and reads only the reconfirmed versions", async () => {
  const { post, click, result, photos, choose, put } = await scannedForm();
  post.mockResolvedValueOnce(Response.json(result));
  await click("Read both pages");
  await click("Continue");
  await click("Edit inquiry");
  change("Date received", "2026-12-14");
  source();
  change(bride, "Saved bride");
  await click("Done");
  await click("Review photos");
  await click("Retake");
  post.mockResolvedValueOnce(Response.json({ kind: "invalid", path: "image" }, { status: 400 }));
  choose();
  await screen.findByText("Use previous photo");
  expect(screen.queryByText("Read both pages")).toBeNull();
  expect(screen.queryByText("View reading")).toBeNull();
  const accepted = { ...photos, front: 4 };
  post.mockImplementationOnce(put).mockResolvedValueOnce(Response.json({ ...result, photos: accepted }));
  await click("Use previous photo");
  await screen.findByText("Read both pages");
  await click("Read both pages");
  await screen.findByText(/For comparison only/);
  expect(JSON.parse(post.mock.calls.at(-1)![1].body)).toEqual(accepted);
  await click("Return to details");
  expect(screen.getByText("Saved bride")).toBeTruthy();
});

it("requires a new comparison and match decision when staff replace imported originals", async () => {
  const { post, click, lookup, result, photos, choose, put, cell } = await scannedForm();
  post.mockResolvedValueOnce(Response.json({
    ...result,
    functions: [{ name: cell("Lunch"), notes: cell("Old instructions"), stays: [] }],
  }));
  await click("Read both pages");
  await click("Continue");
  await click("Edit inquiry");
  expect(field("Date received").value).toBe("");
  expect((button("Done") as HTMLButtonElement).disabled).toBe(true);
  change("Date received", "2026-12-14");
  expect((button("Done") as HTMLButtonElement).disabled).toBe(true);
  source("WhatsApp");
  change(bride, "Correction");
  await click("Done");
  confirmPaper();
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
    bride_name: "Correction",
    functions: [{ name: "Lunch", notes: null }],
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
  change(bride, "Sample");
  await click("Review photos");
  await click("Enter details instead");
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
  expect(screen.getByText(/Check the name and mobile/)).toBeTruthy();
  await click("Edit contact");
  expect(screen.getByText(/Edit each incomplete contact/)).toBeTruthy();
  await click("Edit Contact 2 · Name required");
  change("Full name", "Planner");
  await click("Save");
  await click("Done");
  confirmPaper();
  expect(screen.getByRole("heading", { name: "Function name required" })).toBeTruthy();
  expect((button("Continue") as HTMLButtonElement).disabled).toBe(true);
  await click("Edit function 3 · Name required");
  change("Function", "Breakfast");
  await click("Done");
  expect((button("Continue") as HTMLButtonElement).disabled).toBe(false);
});

it("removes only a mistaken alternate in step 3 and replays the corrected inquiry with its photo", async () => {
  vi.stubGlobal("URL", { createObjectURL: () => "blob:test", revokeObjectURL: vi.fn() });
  const { click, post, onSaved } = start();
  const form = crypto.randomUUID();
  post
    .mockResolvedValueOnce(Response.json({ draft_id: form }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockRejectedValueOnce(Error("lost response"))
    .mockResolvedValueOnce(Response.json({ event_id: id, replayed: true }));
  await click("Scan a paper form");
  fireEvent.change(screen.getByLabelText("Choose photo"), {
    target: { files: [new File(["front"], "front.png", { type: "image/png" })] },
  });
  await screen.findByText("Front uploaded");
  await click("Enter details instead");
  await toBudget(click);
  change("Customer budget (₹)", "120000");
  change("Quoted amount (₹)", "105.05");
  change("Next step", "Call after four");
  change("Event notes · Optional", "Family dinner");
  await click("₹105.05 · Quote details");
  change("What’s included", "Family lunch");
  change("Revision note · Staff only", "Keep terms");
  await click("Done");
  await click("+ Add option");
  change("Option name", "Original estimate");
  change("Quoted amount (₹)", "999");
  change("What’s included", "Extra snacks");
  change("Revision note · Staff only", "Discard terms");
  await click("Done");
  const remove = "Remove option, row 2, Original estimate, ₹999";
  await click(remove);
  const sheet = within(screen.getByRole("dialog", { name: "Remove this option?" }));
  expect(sheet.getByText(/current offer stays the same/).textContent).toContain("Row 1 · Original estimate · ₹105.05");
  expect(sheet.getByText("Family lunch")).toBeTruthy();
  expect(sheet.getByText("Extra snacks")).toBeTruthy();
  await click("Cancel");
  expect(document.activeElement).toBe(button(remove));
  await click(remove);
  await click("Confirm removal");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /Original estimate · ₹105.05/ }));
  expect(screen.queryByText(/₹999/)).toBeNull();
  await click("Review");
  await click("Continue");
  await click("Save event");
  await click("Retry save");
  expect(onSaved).toHaveBeenCalledWith(id);
  const requests = post.mock.calls.filter(([path]) => path === "/api/crm/events");
  expect(requests).toHaveLength(2);
  const body = requests[0][1].body;
  expect(requests[1][1].body).toBe(body);
  expect(body).not.toContain("Discard terms");
  const command = JSON.parse(body);
  expect(command).toMatchObject({
    budget_paise: 12000000,
    estimate_paise: 10505,
    next_promise: "Call after four",
    notes: "Family dinner",
    photos: { draft_id: form, front: 1 },
    quotes: {
      current_option_id: command.quotes.options[0].option_id,
      options: [{ amount_paise: 10505, inclusions: "Family lunch", revision_note: "Keep terms" }],
    },
  });
});

it("requires a deliberate replacement in Edit budget and lets Back restore the original offer", async () => {
  const { click, router, user, post, setVisible } = start();
  await toBudget(click);
  change("Quoted amount (₹)", "200");
  for (const terms of ["Rooms", "Dinner"]) {
    await click("+ Add option");
    const editor = within(screen.getByRole("dialog", { name: "Quote option" }));
    change("Option name", "Package");
    fireEvent.change(editor.getByLabelText("Quoted amount (₹)"), { target: { value: "0" } });
    change("What’s included", terms);
    await click("Done");
  }
  await click("Review");
  change("Private progress update · Optional", "Keep this update");
  await click("Continue");
  change("Note · Optional", "Keep this reminder");
  await click("Back");
  await click("Edit budget");
  const remove = "Remove option, row 1, Original estimate, ₹200";
  const confirm = "Remove and change current offer";
  const choose = () => user.click(screen.getByRole("radio", { name: /Dinner/ }));
  await click(remove);
  expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  expect((button(confirm) as HTMLButtonElement).disabled).toBe(true);
  // Model a browser forwarding a label press to its radio with the original
  // coordinates and click count, instead of jsdom's positionless click.
  const radio = screen.getByRole("radio", { name: /Dinner/ });
  const label = radio.closest("label")!;
  label.addEventListener("click", (event) => event.preventDefault(), { once: true });
  tap(label, 500, 365);
  tap(radio, 501, 365);
  expect(screen.getByRole<HTMLInputElement>("radio", { checked: true }).form).toBeNull();
  const back = () =>
    act(() => {
      expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
    });
  setVisible(false);
  back();
  setVisible(true);
  expect(screen.getByRole("dialog", { name: "Remove this option?" })).toBeTruthy();
  back();
  expect(document.activeElement).toBe(button(remove));
  await click(remove);
  expect((button(confirm) as HTMLButtonElement).disabled).toBe(true);
  await choose();
  tap(button(confirm), 1000, 810);
  tap(button("Done"), 1100, 812);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: /Package · ₹0 Dinner/ }));
  await click("Back");
  expect(screen.getByText("₹200 · GST unknown")).toBeTruthy();
  await click("Edit budget");
  await click(remove);
  await choose();
  await click(confirm);
  await click("Done");
  expect(screen.queryByText(/₹200/)).toBeNull();
  expect(screen.getByText("₹0 · GST unknown")).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  await click("Continue");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  const command = JSON.parse(post.mock.calls[0][1].body);
  expect(command.quotes.options.map((row: { inclusions: string }) => row.inclusions)).toEqual(["Rooms", "Dinner"]);
  expect(command.quotes.current_option_id).toBe(command.quotes.options[1].option_id);
  expect(command.estimate_paise).toBe(0);
  expect(command.progress_note).toBe("Keep this update");
  expect(command.follow_ups[0].note).toBe("Keep this reminder");
});

it("keeps the surviving default name and skips it when adding another option", async () => {
  const { click, user } = start();
  await toBudget(click);
  const add = async (amount: string) => {
    await click("+ Add option");
    const editor = within(screen.getByRole("dialog", { name: "Quote option" }));
    fireEvent.change(editor.getByLabelText("Quoted amount (₹)"), { target: { value: amount } });
    await click("Done");
  };
  await add("100");
  await add("200");
  await user.click(screen.getAllByRole("button", { name: /^Remove option/ })[0]);
  await user.click(screen.getByText(/Option 2 · ₹200 · GST unknown/));
  await click("Remove and change current offer");
  await add("300");
  expect(screen.getByRole("button", { name: /Option 3 · ₹300/ })).toBeTruthy();
  await user.click(screen.getAllByRole("button", { name: /^Remove option/ })[0]);
  const sheet = within(screen.getByRole("dialog", { name: "Remove this option?" }));
  expect(sheet.getByText(/Row 1 · Option 2 · ₹200/)).toBeTruthy();
  expect(sheet.getByRole("radio", { name: /Row 2 · Option 3 · ₹300/ })).toBeTruthy();
});

it("returns a converted quote to a blank field, then accepts an explicit zero without reviving any option", async () => {
  const { click, post } = start();
  await toBudget(click);
  change("Quoted amount (₹)", "100");
  await click("₹100 · Quote details");
  await click("Done");
  const remove = button("Remove option, row 1, Original estimate, ₹100");
  tap(remove, 1000, 490);
  expect(screen.getByText(/clears the quoted amount/)).toBeTruthy();
  tap(button("Confirm removal"), 1100, 490);
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(document.activeElement).toBe(remove);
  fireEvent.click(remove);
  await click("Confirm removal");
  expect(document.activeElement).toBe(field("Quoted amount (₹)"));
  expect(field("Quoted amount (₹)").value).toBe("");
  await click("Review");
  expect(screen.getByText("Not quoted yet")).toBeTruthy();
  await click("Edit budget");
  change("Quoted amount (₹)", "0");
  await click("Done");
  await click("Continue");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  const command = JSON.parse(post.mock.calls[0][1].body);
  expect(command.estimate_paise).toBe(0);
  expect(command).not.toHaveProperty("quotes");
});

it.each(["Step 3", "Edit budget"])("keeps Enter on GST inside the quote editor from %s", async (entry) => {
  const { click, user, lookup, post } = start();
  await toBudget(click);
  change("Quoted amount (₹)", "370000.55");
  change("Next step", "Send both options");
  if (entry === "Edit budget") {
    await click("Review");
    await click("Edit budget");
  }

  await click("+ Add option");
  const dialog = screen.getByRole("dialog", { name: "Quote option" });
  const editor = within(dialog);
  await user.type(editor.getByLabelText("Option name"), "Garden");
  await user.type(editor.getByLabelText("Quoted amount (₹)"), "70000");
  await user.tab();
  const gst = editor.getByLabelText<HTMLSelectElement>("GST");
  expect(document.activeElement).toBe(gst);
  // jsdom does not implicitly submit a native select's form on Enter.
  expect(gst.form).toBeNull();
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(gst);
  expect(editor.getByDisplayValue("Garden")).toBeTruthy();
  expect(editor.getByDisplayValue("70000")).toBeTruthy();
  await user.selectOptions(gst, "included");
  await user.click(editor.getByText("+ Add extra"));
  dialog
    .querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea")
    .forEach((control) => expect(control.form).toBeNull());
  dialog.querySelectorAll("button").forEach((control) => expect(control.type).toBe("button"));
  await user.type(editor.getByLabelText("Extra 1"), "Rooms");
  editor.getByText("Done").focus();
  await user.keyboard("{Enter}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(field("Next step").value).toBe("Send both options");
  expect(button("Make Garden current")).toBeTruthy();
  await click(entry === "Step 3" ? "Review" : "Done");
  expect(screen.getByText("₹3,70,000.55 · GST unknown")).toBeTruthy();
  expect(screen.getByText("Garden · ₹70,000 · GST included")).toBeTruthy();
  expect(lookup).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

it("requires an explicit, valid Save after choosing follow-up details", async () => {
  const { click, user, post } = start();
  await toReview(click);
  await click("Continue");
  const owner = screen.getByLabelText<HTMLSelectElement>("Event owner");
  const assignee = screen.getByLabelText<HTMLSelectElement>("Who will follow up?");
  const save = button("Save event") as HTMLButtonElement;
  await user.selectOptions(assignee, other.id);
  await user.keyboard("{Enter}");
  // A default submit button would be clicked by Enter on either native select.
  expect(save.type).toBe("button");
  expect(post).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.submit(owner.form!);
  });
  expect(post).not.toHaveBeenCalled();
  const date = field("Reminder date");
  date.setCustomValidity("Check date");
  await user.click(save);
  expect(post).not.toHaveBeenCalled();
  expect(button("Save event")).toBe(save);
  expect(save.disabled).toBe(false);
  date.setCustomValidity("");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  save.focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(post).toHaveBeenCalledOnce());
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({
    owner_staff_id: staff.id,
    follow_ups: [{ assignee_staff_id: other.id }],
  });
});

it("preserves the quote and budget drafts on browser Back during a staff access check", async () => {
  const { click, router, setVisible, user } = start();
  const forward = vi.spyOn(history, "forward").mockImplementation(() => {});
  const back = () =>
    act(() => {
      expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
    });
  await toReview(click);
  await click("Edit budget");
  change("Customer budget (₹)", "90000");
  await click("+ Add option");
  const dialog = screen.getByRole<HTMLDialogElement>("dialog", { name: "Quote option" });
  const editor = within(dialog);
  change("Option name", "Garden");
  fireEvent.change(editor.getByLabelText("Quoted amount (₹)"), { target: { value: "70000" } });
  await user.selectOptions(editor.getByLabelText("GST"), "included");

  setVisible(false);
  expect(dialog.open).toBe(false);
  back();
  expect(router.beforePopState.mock.calls.at(-1)![0]({ as: router.asPath })).toBe(true);
  expect(forward).toHaveBeenCalledOnce();
  expect(dialog.open).toBe(false);

  setVisible(true);
  expect(screen.getByRole("dialog", { name: "Quote option" })).toBe(dialog);
  expect(dialog.open).toBe(true);
  expect(editor.getByDisplayValue("Garden")).toBeTruthy();
  expect(editor.getByDisplayValue("70000")).toBeTruthy();
  expect(editor.getByLabelText<HTMLSelectElement>("GST").value).toBe("included");
  expect(field("Customer budget (₹)").value).toBe("90000");

  back();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(field("Customer budget (₹)").value).toBe("90000");
  back();
  expect(screen.getByText("Budget unknown")).toBeTruthy();
  expect(forward).toHaveBeenCalledTimes(3);
});

it("keeps the budget on phone Back from quote details and submits the selected package", async () => {
  const { click, post, router } = start();
  await toReview(click);
  await click("Edit budget");
  change("Customer budget (₹)", "120");
  change("Quoted amount (₹)", "100");
  await click("+ Add option");
  change("Option name", "Discard");
  act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
  });
  expect(screen.queryByRole("dialog", { name: "Quote option" })).toBeNull();
  expect(field("Customer budget (₹)").value).toBe("120");
  await click("+ Add option");
  const nested = within(screen.getByRole("dialog", { name: "Quote option" }));
  change("Option name", "Dinner");
  fireEvent.change(nested.getByLabelText("Quoted amount (₹)"), { target: { value: "110.05" } });
  fireEvent.click(nested.getByText("Done"));
  await click("Make Dinner current");
  await click("Done");
  await click("Continue");
  post.mockResolvedValueOnce(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  const command = JSON.parse(post.mock.calls[0][1].body);
  expect(command.quotes.options.map((item: { name: string }) => item.name)).toEqual([
    "Original estimate",
    "Dinner",
  ]);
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
  await click("Edit budget");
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
  fireEvent.click(within(screen.getByRole("dialog", { name: "Quote option" })).getByText("Done"));
  await click("Review photos");
  post.mockResolvedValueOnce(Response.json({ ...reading, quotes: [{ amount: cell("80") }] }));
  await click("Read both pages");
  await click("Return to details");
  expect(screen.queryByText(/Review paper option 1/)).toBeNull();
  expect(screen.getByText(/Lunch · ₹115.75/)).toBeTruthy();
  await click("Done");
  expect(screen.getByText("Price · 120.50")).toBeTruthy();
  expect(screen.queryByText("Price · 80")).toBeNull();
  confirmPaper();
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

it("returns to each section, cancelling only the current correction before a manual save", async () => {
  const { click, post, lookup } = start();
  await toReview(click);
  await click("Edit inquiry");
  expect(screen.queryByLabelText(paper)).toBeNull();
  change(bride, "Test Bride");
  await click("Done");
  expect(document.activeElement).toBe(button("Edit inquiry"));
  await click("Edit next steps");
  change("Who will follow up?", other.id);
  change("Time (IST)", "13:42");
  change("Note · Optional", "Review the menu");
  await click("Done");
  expect(document.activeElement).toBe(button("Edit next steps"));
  expect(screen.getByText(/1:42 pm IST/)).toBeTruthy();
  await click("Edit next steps");
  await click("+ Add another follow-up");
  await click("Back");
  expect(document.activeElement).toBe(button("Edit next steps"));
  await click("Edit progress update");
  change("Private progress update · Optional", "Draft only");
  await click("Back");
  expect(document.activeElement).toBe(button("Edit progress update"));
  expect(screen.queryByText("Draft only")).toBeNull();
  expect(lookup).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  await click("Continue");
  post.mockResolvedValue(Response.json({ event_id: id, replayed: false }));
  await click("Save event");
  const command = JSON.parse(post.mock.calls[0][1].body);
  expect(command).toMatchObject({ bride_name: "Test Bride" });
  expect(command).not.toHaveProperty("form_number");
  expect(command.follow_ups).toEqual([
    expect.objectContaining({
      assignee_staff_id: other.id,
      recipient_key: command.contacts[0].key,
      note: "Review the menu",
      due_at: expect.stringContaining("T13:42:00+05:30"),
    }),
  ]);
});

it("keeps the full update in the focused editor, cancels just that edit and validates Done", async () => {
  const { click, lookup, post } = start();
  await toReview(click);
  change(privateUpdate, "Original update");
  await click("Edit progress update");
  expect(field(privateUpdate).value).toBe("Original update");
  change(privateUpdate, fullUpdate + "!");
  expect(field(privateUpdate).value).toBe(fullUpdate + "!");
  expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  fireEvent.submit(field(privateUpdate).form!);
  await click("Shorten private update");
  expect(document.activeElement).toBe(field(privateUpdate));
  await click("Back");
  expect(field(privateUpdate).value).toBe("Original update");
  await click("Edit progress update");
  change(privateUpdate, fullUpdate);
  await click("Done");
  expect(document.activeElement).toBe(button("Edit progress update"));
  expect(field(privateUpdate).value).toBe(fullUpdate);
  expect(lookup).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
});

function confirmPaper() {
  expect(button("Continue").hasAttribute("disabled")).toBe(true);
  const status = screen.getByText(/items? to check/);
  fireEvent.click(status);
  for (const input of screen.getAllByRole("checkbox", { name: /^Checked / })) fireEvent.click(input);
  expect(screen.getByText("All items checked")).toBeTruthy();
}

it("blocks missing and invalid additional numbers before rechecking and freezing a corrected retry", async () => {
  const { post, click, result, photos, cell, lookup } = await scannedForm();
  post.mockResolvedValueOnce(
    Response.json({
      ...result,
      inquiry: { channel: cell("call"), received_on: cell("2026-12-11") },
      contacts: [
        ...result.contacts,
        { full_name: cell("Second") },
        { full_name: cell("Third"), phone: cell("123") },
      ],
      progress: [{ notes: cell("paper text only") }],
      next_steps: [{ action: cell("Send a message") }],
    }),
  );
  await click("Read both pages");
  change("Primary contact", "0");
  await click("Continue");
  expect(screen.getAllByText("Mobile number required")).toHaveLength(2);
  expect(screen.getByText(/paper text only/)).toBeTruthy();
  expect(screen.getByText(/Send a message/)).toBeTruthy();
  confirmPaper();
  expect(button("Continue").hasAttribute("disabled")).toBe(true);
  await click("Edit contact");
  for (const name of ["Second", "Third"]) {
    await click("Edit " + name);
    change("Mobile number", "9876502424");
    await click("Save");
  }
  await click("Back");
  expect(screen.getAllByText("Mobile number required")).toHaveLength(2);
  expect(screen.getByText("All items checked")).toBeTruthy();
  expect(lookup).not.toHaveBeenCalled();
  await click("Edit contact");
  for (const name of ["Second", "Third"]) {
    await click("Edit " + name);
    change("Mobile number", "9876502424");
    await click("Save");
  }
  await click("Done");
  await click("Edit next steps");
  change("Reminder date", "2027-01-01");
  change("Time (IST)", "15:30");
  await click("Done");
  await click("Continue");
  expect(JSON.parse(lookup.mock.calls[0][1].body)).toHaveLength(3);
  post
    .mockRejectedValueOnce(new Error("lost response"))
    .mockResolvedValueOnce(Response.json({ event_id: id, replayed: true }));
  await click("Save event");
  await click("Retry save");
  const writes = post.mock.calls.filter(([url]) => url === "/api/crm/events");
  expect(writes).toHaveLength(2);
  expect(writes[0][1].body).toEqual(writes[1][1].body);
  expect(JSON.parse(writes[1][1].body).photos).toEqual(photos);
  expect(writes[1][1].body).not.toMatch(/paper text only|Send a message|uncertain/);
}, 15000);

it("requires an explicit source, clears roles and drops custom text on replacement", async () => {
  const { user } = start();
  change("Full name", "Demo");
  change("Mobile number", "9876543210");
  const nextDisabled = () => button("Next").hasAttribute("disabled");
  expect(nextDisabled()).toBe(true);
  screen.getByRole("combobox", { description: "Choose an inquiry source to continue." });
  source("Other");
  change("Other source", "  ");
  screen.getByRole("textbox", { description: "Enter a source or choose another option." });
  expect(nextDisabled()).toBe(true);
  change("Other source", "Show");
  expect(nextDisabled()).toBe(false);
  source("Google");
  expect(screen.queryByLabelText("Other source")).toBeNull();
  const role = field("Relationship or role");
  await user.click(role);
  await user.keyboard("{End}{Enter}");
  expect(nextDisabled()).toBe(true);
  screen.getByRole("textbox", { description: "Enter a role or clear the selection." });
  change("Other role", "Cousin");
  await user.click(role);
  await user.keyboard("{Home}{Enter}");
  expect(screen.queryByLabelText("Other role")).toBeNull();
  expect(role.textContent).toContain("Bride");
  await user.click(role);
  await user.keyboard("{End}{Enter}");
  expect(role.textContent).toContain("optional");
  expect(nextDisabled()).toBe(false);
});

it("keeps initial selections and Review corrections when a picker survives staff checks", async () => {
  const { click, router, user, setVisible, post } = start();
  vi.spyOn(history, "forward").mockImplementation(() => {});
  const back = () => act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
  });
  function recheck() {
    const trigger = screen.getByRole("combobox", { expanded: true });
    const highlight = trigger.getAttribute("aria-activedescendant");
    setVisible(false);
    expect(trigger.isConnected).toBe(false);
    setVisible(true);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-activedescendant")).toBe(highlight);
  }

  change("Full name", "Demo Caller");
  await user.click(field("Relationship or role"));
  await user.click(screen.getByRole("option", { name: "Bride" }));
  await user.click(field("Relationship or role"));
  await user.keyboard("{End}");
  recheck();
  back();
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(field("Relationship or role"));
  expect(field("Relationship or role").textContent).toContain("Bride");
  await user.click(field("Inquiry source"));
  await user.keyboard("{End}");
  recheck();
  await user.keyboard("{Enter}");
  change("Other source", "Expo");
  await user.click(field("Inquiry source"));
  await user.keyboard("{Home}");
  recheck();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(field("Other source").value).toBe("Expo");
  expect(field("Full name").value).toBe("Demo Caller");

  await toReview(click);
  await click("Edit inquiry");
  change(bride, "Meera");
  source("Other");
  change("Other source", "Fair stand");
  await user.click(field("Inquiry source"));
  await user.keyboard("{Home}");
  recheck();
  recheck();
  back();
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(field("Inquiry source"));
  expect(field("Other source").value).toBe("Fair stand");
  expect(field(bride).value).toBe("Meera");
  await user.click(field("Inquiry source"));
  await user.tab();
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(field("Other source"));
  await click("Back");
  await click("Edit inquiry");
  expect(field("Inquiry source").textContent).toContain("Phone call");
  expect(field(bride).value).toBe("");
  expect(post).not.toHaveBeenCalled();
});

it("closes only the picker on phone Back in intake and the nested contact editor", async () => {
  const { click, router, user } = start();
  vi.spyOn(history, "forward").mockImplementation(() => {});
  const back = () => act(() => {
    expect(router.beforePopState.mock.calls.at(-1)![0]({ as: "/crm/events" })).toBe(false);
  });
  change("Full name", "Demo");
  change("Mobile number", "9876543210");
  source("Other");
  change("Other source", "Expo");
  await user.click(field("Inquiry source"));
  back();
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(field("Inquiry source"));
  expect(field("Other source").value).toBe("Expo");
  await click("+ Add contact");
  change("Full name", "Unsaved", 1);
  await user.click(field("Relationship or role", 1));
  back();
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(field("Relationship or role", 1));
  expect(field("Full name", 1).value).toBe("Unsaved");
  back();
  expect(screen.queryByRole("dialog")).toBeNull();
});
