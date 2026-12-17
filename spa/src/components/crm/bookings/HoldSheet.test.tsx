// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { parseReservationCommand } from "../../../utils/lib/crm/holds";
import type { Session } from "../follow-ups/model";
import { stubDialog } from "../ui/stubDialog";
import { HoldSheet, type Selection } from "./HoldSheet";

const auth = { data: { session: { user: { id: "verified" }, access_token: "fixture" } } };
const getSession = vi.fn(async () => auth);
const session = {
  staff: { id: "a", auth_user_id: "verified" },
  client: { auth: { getSession } },
  recheck: vi.fn(),
} as unknown as Session;
vi.mock("../session", () => ({ useCrmSession: () => session }));
vi.mock("../../../utils/lib/crm/reads", () => ({
  listActiveStaff: async () => [
    { id: "a", display_name: "Demo A" },
    { id: "b", display_name: "Demo B" },
  ],
}));
const event = {
  id: "event",
  revision: 4,
  stage: "new_inquiry",
  owner_staff_id: "b",
  functions: [
    {
      id: "w",
      name: "Wedding",
      event_date: "2027-02-12",
      start_time: "10:00",
      end_time: "16:00",
      guest_count: 250,
      choices: { venues: ["Blue House"] },
    },
    { id: "r", name: "Reception", event_date: "2027-02-13" },
  ],
  contacts: [
    { id: "primary", is_primary: true, person: { phone_e164: "+919000000103", full_name: "Demo Customer" } },
  ],
} as unknown as EventRecord;
const data = { review: "first", covered: [], links: [] };
const period = {
  start: "2027-02-12T04:30:00Z",
  end: "2027-02-12T10:30:00Z",
  venues: ["Blue House"],
  functions: [{ id: "w", name: "Wedding", guests: 250 }],
};
const hold = {
  action: "hold",
  proof: "a".repeat(64),
  customer: "Demo Customer",
  periods: [period],
  converts: false,
  reopens: false,
};
const release = {
  ...hold,
  action: "release_hold",
  periods: [
    period,
    {
      ...period,
      venues: ["Glass House"],
      start: "2027-02-13T12:30Z",
      end: "2027-02-13T16:30Z",
      functions: [{ id: "r", name: "Reception", guests: 180 }],
    },
  ],
};
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const saved = { revision: 5, replayed: false };
const fetcher = vi.fn();
const calls = () => fetcher.mock.calls.map(([, init]) => JSON.parse(init.body));
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
function sheet(mode: "hold" | "release_hold" = "hold", original = event) {
  const selection: Selection = { mode, event: original, data, functionId: "w" };
  const props = { session, selection, close: vi.fn(), refresh: vi.fn(), stale: false };
  const view = render(<HoldSheet {...props} />);
  return { ...props, ...view };
}

beforeEach(() => {
  stubDialog();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  fetcher.mockReset();
});

it("prefills a complete function and makes exactly one explicitly confirmed request", async () => {
  fetcher.mockResolvedValueOnce(response({ ...hold, converts: true })).mockResolvedValueOnce(response(saved));
  const { close } = sheet();
  expect(button("Confirm hold")).toHaveProperty("disabled", true);
  await screen.findByText("Wedding · Blue House");
  screen.getByText("Fri, 12 Feb 2027");
  screen.getByText("10:00 am – 4:00 pm IST");
  screen.getByText("Demo Customer");
  screen.getByText("250");
  screen.getByText(/convert the event and close/);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(calls()).toEqual([
    { action: "review_hold", event_id: "event", revision: 4, function_id: "w", fill: {} },
  ]);
  click("Confirm hold");
  click("Confirm hold");
  await waitFor(() => expect(close).toHaveBeenCalledWith({ revision: 5 }));
  expect(calls()).toHaveLength(2);
  expect(calls()[1]).toEqual({
    action: "hold",
    event_id: "event",
    revision: 4,
    function_id: "w",
    fill: {},
    request_id: expect.any(String),
    proof: hold.proof,
  });
});

it.each(["hold", "release_hold"] as const)(
  "submits server-parseable %s review, decision and recovery bodies",
  async (mode) => {
    const id = crypto.randomUUID();
    const selection = {
      event: { ...event, id: crypto.randomUUID(), functions: [{ ...event.functions[0], id }] },
      mode,
      functionId: id,
      data,
    };
    const review = {
      ...hold,
      action: mode,
      periods: [{ ...period, functions: [{ ...period.functions[0], id }] }],
    };
    fetcher
      .mockResolvedValueOnce(response(review))
      .mockRejectedValueOnce(Error("Lost response"))
      .mockResolvedValueOnce(response({ revision: 5, replayed: true }));
    const close = vi.fn();
    render(
      <HoldSheet session={session} selection={selection} stale={false} close={close} refresh={vi.fn()} />,
    );
    await screen.findByText("Wedding · Blue House");
    click(mode === "hold" ? "Confirm hold" : "Release hold");
    await waitFor(() => expect(close).toHaveBeenCalledWith({ revision: 5 }));
    expect(calls()).toHaveLength(3);
    for (const body of calls()) expect(parseReservationCommand(body)).toEqual(body);
  },
);

it("explains unsupported venues and only offers properties recognized by Booking", async () => {
  const single = {
    ...event,
    functions: [{ ...event.functions[0], choices: { ...event.functions[0].choices!, venues: [] } }],
  };
  fetcher.mockResolvedValueOnce(response(hold));
  sheet("hold", single);
  screen.getByText("Booking has no matching venue for Annex, Daffodil.");
  expect(screen.queryByLabelText("Daffodil")).toBeNull();
  expect(screen.queryByLabelText("Annex")).toBeNull();
  expect(screen.queryByText("Check again")).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  await userEvent.click(screen.getByLabelText("Blue House"));
  await screen.findByText("Wedding · Blue House");
  expect(calls()[0].fill).toEqual({ venues: ["Blue House"] });
});

it("only requests the unanswered guest count and invalidates a preview when that answer changes", async () => {
  const single = { ...event, functions: [{ ...event.functions[0], guest_count: null }] };
  fetcher.mockResolvedValueOnce(
    response({ ...hold, periods: [{ ...period, functions: [{ id: "w", name: "Wedding", guests: 0 }] }] }),
  );
  sheet("hold", single);
  const field = screen.getByLabelText("Guests");
  expect(screen.queryByLabelText("Date")).toBeNull();
  expect(screen.queryByLabelText("Start time")).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  const user = userEvent.setup();
  await user.type(field, "0");
  await screen.findByText("Wedding · Blue House");
  expect(calls()[0].fill).toEqual({ guest_count: 0 });
  expect(button("Confirm hold")).toHaveProperty("disabled", false);
  await user.clear(field);
  expect(button("Confirm hold")).toHaveProperty("disabled", true);
  expect(screen.queryByText("Wedding · Blue House")).toBeNull();
  const warn = vi.spyOn(window, "confirm").mockReturnValue(false);
  click("Close");
  expect(warn).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledOnce();
});

it("shows every affected function and date and sends nothing when the rep keeps the hold", async () => {
  fetcher.mockResolvedValueOnce(response(release));
  const { close } = sheet("release_hold");
  await screen.findByText("Wedding · Blue House");
  screen.getByText("Reception · Glass House");
  screen.getByText("Sat, 13 Feb 2027");
  screen.getByText("6:00 pm – 10:00 pm IST");
  screen.getByText(/reservation returns to Inquiry/);
  expect(button("Release hold").dataset.tone).toBe("danger");
  click("Keep hold");
  expect(close).toHaveBeenCalledWith(undefined);
  expect(calls()).toEqual([{ action: "review_release", event_id: "event", revision: 4, function_id: "w" }]);
});

it("shows a changed request alongside the actual guest count when releasing", async () => {
  fetcher.mockResolvedValueOnce(
    response({
      ...release,
      periods: [{ ...period, functions: [{ ...period.functions[0], bookingGuests: 0 }] }],
    }),
  );
  sheet("release_hold");
  await screen.findByText("Guests in Booking");
  screen.getByText("Requested guests");
  screen.getByText("250");
  screen.getByText("0");
  click("Keep hold");
  expect(calls()).toHaveLength(1);
});

it("reopens a converted inquiry with a visible owner and a real follow-up", async () => {
  fetcher
    .mockResolvedValueOnce(response({ ...release, reopens: true }))
    .mockResolvedValueOnce(response(saved));
  const { close } = sheet("release_hold", { ...event, stage: "converted" });
  await screen.findByText("Reception · Glass House");
  expect(await screen.findByLabelText("Event owner")).toHaveProperty("value", "b");
  screen.getByText(/Releasing will reopen this event/);
  click("Release hold");
  await waitFor(() => expect(close).toHaveBeenCalledWith({ revision: 5 }));
  expect(calls()[1]).toMatchObject({
    action: "release_hold",
    proof: release.proof,
    function_id: "w",
    reopen: { owner: "b", item: { recipient_contact_id: "primary", assignee_staff_id: "a", action: "call" } },
  });
});

it("discards stale or malformed reviews and never enables a release without the exact scope", async () => {
  fetcher.mockResolvedValueOnce(response(release));
  const props = sheet("release_hold");
  await screen.findByText("Wedding · Blue House");
  props.rerender(<HoldSheet {...props} stale />);
  expect(screen.queryByText("Release hold")).toBeNull();
  expect(screen.queryByText("Wedding · Blue House")).toBeNull();
  fetcher.mockResolvedValueOnce(response({ ...release, periods: [release.periods[1]] }));
  props.rerender(<HoldSheet {...props} stale={false} />);
  await screen.findByText("Check again");
  expect(screen.queryByText("Release hold")).toBeNull();
  expect(calls().map((c) => c.action)).toEqual(["review_release", "review_release"]);
});

it("refreshes to show a competing rep and does not offer a stale retry", async () => {
  fetcher.mockResolvedValueOnce(response(hold)).mockResolvedValueOnce(response({ kind: "conflict" }, 409));
  const { close } = sheet();
  await screen.findByText("Wedding · Blue House");
  click("Confirm hold");
  await waitFor(() => expect(close).toHaveBeenCalledWith("conflict"));
  expect(calls().map((c) => c.action)).toEqual(["review_hold", "hold"]);
});

it("finds the committed receipt after losing a response without sending a second write", async () => {
  fetcher
    .mockResolvedValueOnce(response(hold))
    .mockRejectedValueOnce(Error("Lost response"))
    .mockResolvedValueOnce(response({ revision: 5, replayed: true }));
  const { close } = sheet();
  await screen.findByText("Wedding · Blue House");
  click("Confirm hold");
  await waitFor(() => expect(close).toHaveBeenCalledWith({ revision: 5 }));
  expect(calls().map((c) => c.action)).toEqual(["review_hold", "hold", "reconcile"]);
  expect(calls()[2].decision).toEqual(calls()[1]);
});

it("keeps an unresolved release read-only until the original decision is proven uncommitted", async () => {
  fetcher
    .mockResolvedValueOnce(response(release))
    .mockResolvedValueOnce(response({ revision: 3 }))
    .mockRejectedValueOnce(Error("Offline"))
    .mockResolvedValueOnce(response({ committed: false }))
    .mockResolvedValueOnce(response(saved));
  const { close } = sheet("release_hold");
  await screen.findByText("Reception · Glass House");
  click("Release hold");
  await screen.findByText("Check result");
  expect(screen.queryByText("Release hold")).toBeNull();
  expect(screen.queryByText("Retry release")).toBeNull();
  expect(screen.queryByText("Keep hold")).toBeNull();
  click("Check result");
  await screen.findByText("Retry release");
  click("Retry release");
  await waitFor(() => expect(close).toHaveBeenCalledWith({ revision: 5 }));
  expect(calls().map((c) => c.action)).toEqual([
    "review_release",
    "release_hold",
    "reconcile",
    "reconcile",
    "release_hold",
  ]);
  expect(calls()[2].decision).toEqual(calls()[1]);
  expect(calls()[3].decision).toEqual(calls()[1]);
  expect(calls()[4].request_id).not.toBe(calls()[1].request_id);
  expect(calls()[4]).toEqual({ ...calls()[1], request_id: expect.any(String) });
});

it("rechecks access instead of using an account that changed during consent", async () => {
  fetcher.mockResolvedValueOnce(response(hold));
  sheet();
  await screen.findByText("Wedding · Blue House");
  getSession.mockResolvedValueOnce({ data: { session: { user: { id: "other" }, access_token: "other" } } });
  click("Confirm hold");
  await waitFor(() => expect(session.recheck).toHaveBeenCalledOnce());
  expect(calls()).toHaveLength(1);
});

it("requires a new review when Booking cannot verify the slot at confirmation", async () => {
  fetcher
    .mockResolvedValueOnce(response(hold))
    .mockResolvedValueOnce(response({ kind: "uncertain" }, 409))
    .mockResolvedValueOnce(response({ ...hold, proof: "b".repeat(64) }))
    .mockResolvedValueOnce(response(saved));
  const { close } = sheet();
  await screen.findByText("Wedding · Blue House");
  click("Confirm hold");
  await screen.findByText("Check again");
  expect(screen.queryByText("Confirm hold")).toBeNull();
  expect(screen.queryByText("Wedding · Blue House")).toBeNull();
  click("Check again");
  await screen.findByText("Wedding · Blue House");
  click("Confirm hold");
  await waitFor(() => expect(close).toHaveBeenCalledWith({ revision: 5 }));
  expect(calls().map((c) => c.action)).toEqual(["review_hold", "hold", "review_hold", "hold"]);
  expect(calls()[3].proof).toBe("b".repeat(64));
});

it("drops a proven uncommitted retry when the rep reviews another revision", async () => {
  fetcher
    .mockResolvedValueOnce(response(hold))
    .mockRejectedValueOnce(Error("Offline"))
    .mockResolvedValueOnce(response({ committed: false }))
    .mockResolvedValueOnce(response({ ...hold, proof: "c".repeat(64) }))
    .mockResolvedValueOnce(response({ ...saved, revision: 6 }));
  const props = sheet();
  await screen.findByText("Wedding · Blue House");
  click("Confirm hold");
  await screen.findByText("Retry hold");
  const latest = vi.fn();
  props.rerender(<HoldSheet {...props} stale latest={latest} />);
  click("Review latest");
  expect(latest).toHaveBeenCalledOnce();
  props.rerender(
    <HoldSheet {...props} selection={{ ...props.selection, event: { ...event, revision: 5 } }} />,
  );
  await screen.findByText("Wedding · Blue House");
  expect(screen.queryByText("Retry hold")).toBeNull();
  click("Confirm hold");
  await waitFor(() => expect(props.close).toHaveBeenCalledWith({ revision: 6 }));
  expect(calls()[4]).toMatchObject({ action: "hold", revision: 5, proof: "c".repeat(64) });
  expect(calls()[4].request_id).not.toBe(calls()[1].request_id);
});

const changedCoverage = {
  ...data,
  links: [
    {
      id: "53",
      booking: { id: "53", name: "Demo Customer", phone: "9000000103", status: "inquiry", periods: [] },
      verified_status: "preconfirmed",
      names: { w: "Wedding" },
      functions: ["w"],
      current: ["w"],
      covered: [],
      retired: false,
    },
  ],
};
function reopen() {
  const selection: Selection = {
    event: { ...event, stage: "converted" },
    data: changedCoverage,
    mode: "reopen",
  };
  const props = { selection, session, close: vi.fn(), stale: false, refresh: vi.fn() };
  return { ...props, ...render(<HoldSheet {...props} />) };
}

it.each(["release_hold", "reopen"])("requires a complete reminder before submitting %s", async (mode) => {
  const releaseHold = mode === "release_hold";
  if (releaseHold) {
    fetcher.mockResolvedValueOnce(response({ ...release, reopens: true }));
    sheet("release_hold", { ...event, stage: "converted" });
    await screen.findByText("Reception · Glass House");
  } else reopen();
  const confirm = releaseHold ? "Release hold" : "Reopen with follow-up";
  for (const label of ["Reminder date", "Time (IST)"]) {
    const field = (await screen.findByLabelText(label)) as HTMLInputElement;
    const value = field.value;
    fireEvent.change(field, { target: { value: "" } });
    expect(button(confirm)).toHaveProperty("disabled", true);
    click(confirm);
    expect(calls().map((c) => c.action)).toEqual(releaseHold ? ["review_release"] : []);
    fireEvent.change(field, { target: { value } });
    expect(button(confirm)).toHaveProperty("disabled", false);
  }
});

it("preserves the owner and follow-up draft across Back, Close and an updated cancellation review", async () => {
  const discard = vi.spyOn(window, "confirm").mockReturnValue(false);
  fetcher.mockResolvedValueOnce(response({ kind: "changed" }, 409)).mockResolvedValueOnce(response(saved));
  const props = reopen();
  screen.getByText("Booking #53 · Inquiry");
  screen.getByText("Check coverage for Wedding.");
  screen.getByText(/won’t free any dates in Booking/);
  fireEvent.change(await screen.findByLabelText("Event owner"), { target: { value: "a" } });
  fireEvent.change(screen.getByLabelText(/Who will follow up/), { target: { value: "b" } });
  fireEvent.change(screen.getByLabelText(/Note/), { target: { value: "Check the other dates" } });
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  click("Close");
  expect(discard).toHaveBeenCalledTimes(2);
  expect(props.close).not.toHaveBeenCalled();
  click("Reopen with follow-up");
  await screen.findByText(/Booking changed/);
  expect(calls()[0]).toMatchObject({
    action: "reopen",
    review: "first",
    owner: "a",
    item: { assignee_staff_id: "b", note: "Check the other dates" },
  });
  click("Refresh event");
  expect(props.refresh).toHaveBeenCalledOnce();
  const latest = vi.fn();
  props.rerender(<HoldSheet {...props} stale latest={latest} />);
  expect(screen.queryByText("Reopen with follow-up")).toBeNull();
  click("Review latest");
  expect(latest).toHaveBeenCalledOnce();
  props.rerender(
    <HoldSheet
      {...props}
      selection={{ ...props.selection, data: { ...changedCoverage, review: "fresh" } }}
    />,
  );
  await screen.findByDisplayValue("Check the other dates");
  expect(screen.getByLabelText("Event owner")).toHaveProperty("value", "a");
  expect(screen.getByLabelText(/Who will follow up/)).toHaveProperty("value", "b");
  expect(fetcher).toHaveBeenCalledOnce();
  click("Reopen with follow-up");
  await waitFor(() => expect(props.close).toHaveBeenCalledWith({ revision: 5 }));
  expect(calls()[1]).toMatchObject({
    action: "reopen",
    review: "fresh",
    owner: "a",
    item: { assignee_staff_id: "b", note: "Check the other dates" },
  });
  expect(calls()[0].request_id).not.toBe(calls()[1].request_id);
});

it.each(["hold", "release_hold", "reopen"] as const)(
  "pins %s to the reviewed revision through delayed authentication and a newer event read",
  async (mode) => {
    const pending = Promise.withResolvers<typeof auth>();
    if (mode !== "reopen") fetcher.mockResolvedValueOnce(response(mode === "hold" ? hold : release));
    const props = mode === "reopen" ? reopen() : sheet(mode);
    if (mode === "reopen") await screen.findByLabelText("Event owner");
    else await screen.findByText("Wedding · Blue House");
    getSession.mockReturnValueOnce(pending.promise);
    fetcher.mockResolvedValueOnce(response({ kind: "stale" }, 409));
    click(mode === "hold" ? "Confirm hold" : mode === "reopen" ? "Reopen with follow-up" : "Release hold");
    props.rerender(<HoldSheet {...props} stale session={{ ...session, listVersion: 2 }} />);
    expect(calls().filter((c) => c.action === mode)).toHaveLength(0);
    await act(async () => pending.resolve(auth));
    await screen.findByText(/This event changed/);
    expect(calls().filter((c) => c.action === mode)).toEqual([
      expect.objectContaining({
        action: mode,
        revision: 4,
        event_id: "event",
        ...(mode === "reopen" ? { review: "first" } : { proof: hold.proof, function_id: "w" }),
      }),
    ]);
    expect(props.close).not.toHaveBeenCalled();
  },
);

it("keeps guest changes editable after a rejected request with no retry of the rejected write", async () => {
  fetcher
    .mockResolvedValueOnce(response(hold))
    .mockResolvedValueOnce(response({ kind: "invalid" }, 400))
    .mockResolvedValueOnce(response({ ...hold, proof: "f".repeat(64) }))
    .mockResolvedValueOnce(response(saved));
  const props = sheet("hold", { ...event, functions: [{ ...event.functions[0], guest_count: null }] });
  fireEvent.change(screen.getByLabelText(/Guests/), { target: { value: "250" } });
  await screen.findByText("Wedding · Blue House");
  click("Confirm hold");
  await screen.findByText(/Check the details/);
  expect(screen.queryByText("Retry hold")).toBeNull();
  fireEvent.change(screen.getByLabelText(/Guests/), { target: { value: "251" } });
  await screen.findByText("Wedding · Blue House");
  expect(calls().map((c) => c.action)).toEqual(["review_hold", "hold", "review_hold"]);
  click("Confirm hold");
  await waitFor(() => expect(props.close).toHaveBeenCalledWith({ revision: 5 }));
  expect(calls()[3]).toMatchObject({ action: "hold", fill: { guest_count: 251 }, proof: "f".repeat(64) });
});
