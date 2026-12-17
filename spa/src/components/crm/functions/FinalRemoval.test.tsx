// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "../follow-ups/model";
import { functionDraft } from "../../../utils/lib/crm/functions";
import { parseReservationCommand } from "../../../utils/lib/crm/holds";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { ModalVisibility } from "../ui/feedback";
import { stubDialog } from "../ui/stubDialog";
import { SavedFunctions } from "./Functions";
import type { RemovalContext } from "./useFinalRemoval";

const original = {
  ...functionDraft(),
  id: crypto.randomUUID(),
  name: "Farewell",
  guest_count: 40,
  event_date: "2027-02-12",
  start_time: "10:00",
  end_time: "14:00",
  choices: { ...functionDraft().choices, venues: ["Blue House"] },
};
const held = { ...original, name: "Wedding", id: crypto.randomUUID() };
const event = {
  id: crypto.randomUUID(),
  stage: "new_inquiry",
  revision: 6,
  functions: [held, original],
} as unknown as EventRecord;
const fetch = vi.fn();
const auth = vi.fn();
const onChanged = vi.fn();
const recheck = vi.fn();
const proof = "a".repeat(64);
let session: Session;
function view(
  update: Partial<RemovalContext> = {},
  props: Pick<React.ComponentProps<typeof SavedFunctions>, "disabled" | "availability"> = {},
) {
  const removal = {
    eventId: event.id,
    plan: { function_id: original.id, proof },
    enabled: true,
    session,
    onChanged,
    ...update,
  };
  return (
    <SavedFunctions
      {...props}
      authUserId={removal.session.staff.auth_user_id}
      event={event}
      linked={[held.id]}
      client={removal.session.client}
      recheck={recheck}
      onChanged={vi.fn()}
      removal={removal}
    />
  );
}
const privateView = (visible: boolean) => (
  <ModalVisibility.Provider value={visible}>{view()}</ModalVisibility.Provider>
);
const authResult = (id = "demo") => ({ data: { session: { access_token: "demo-token", user: { id } } } });
const ok = (value: unknown) => ({ ok: true, json: async () => value });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const sent = () => fetch.mock.calls.map(([, opts]) => JSON.parse(opts.body));
function review() {
  click(/Edit Farewell/);
  click("Delete");
  return within(screen.getByRole("dialog", { name: "Delete Farewell?" }));
}
function start() {
  const sheet = review();
  expect(sheet.getByText(/will convert the inquiry and close open follow-ups and visits/)).toBeTruthy();
  expect(sheet.getByText(/12 Feb 2027/)).toBeTruthy();
  expect(sheet.getByText("Blue House")).toBeTruthy();
  fireEvent.click(sheet.getByRole("button", { name: "Delete" }));
  expect(document.activeElement).toBe(sheet.getByRole("button", { name: "Undo" }));
  expect(sheet.getByRole("status").textContent).toContain("Deletion pending · 5 seconds");
  expect(sheet.getByRole("status").contains(document.activeElement)).toBe(true);
}
beforeEach(() => {
  stubDialog();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetch);
  auth.mockResolvedValue(authResult());
  session = {
    staff: { id: crypto.randomUUID(), auth_user_id: "demo" },
    client: { auth: { getSession: auth } },
    listVersion: 1,
    recheck,
  } as unknown as Session;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  sessionStorage.clear();
});

it("discloses conversion, preserves a full five seconds of Undo and makes no request on Undo", async () => {
  render(view());
  start();
  await advance(4999);
  expect(auth).not.toHaveBeenCalled();
  click("Undo");
  await advance(5000);
  expect(screen.getByText(/Deletion cancelled/)).toBeTruthy();
  expect(screen.getByRole("dialog", { name: "Edit function" })).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
  expect(onChanged).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);
});

it.each([
  "pagehide",
  "beforeunload",
  "blur",
  "offline",
  "hidden",
  "unmount",
  "staff",
  "coverage",
  "checking",
  "suspended",
])("cancels on %s without a late write", async (reason) => {
  const mounted = render(view());
  start();
  await advance(3000);
  if (reason === "hidden") {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
  } else if (reason === "unmount") {
    mounted.unmount();
    render(view());
  } else if (reason === "staff") {
    mounted.rerender(
      view({
        session: {
          ...session,
          staff: { ...session.staff, id: crypto.randomUUID(), auth_user_id: "another" },
        },
      }),
    );
    expect(screen.queryByText(/Deletion cancelled/)).toBeNull();
    mounted.rerender(view());
  } else if (reason === "coverage")
    mounted.rerender(view({ plan: { function_id: original.id, proof: "b".repeat(64) } }));
  else if (reason === "checking") {
    mounted.rerender(view({ enabled: false }));
    mounted.rerender(view());
  } else if (reason === "suspended") vi.setSystemTime(Date.now() + 50000);
  else fireEvent(window, new Event(reason));
  await advance(10000);
  if (reason === "pagehide" || reason === "beforeunload") {
    mounted.unmount();
    render(view());
  }
  if (reason === "blur") fireEvent(window, new Event("focus"));
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.getByText(/Deletion cancelled/)).toBeTruthy();
  expect(sessionStorage.length).toBe(0);
});

it.each(["staff", "hidden", "slow"])(
  "checks again after authentication during %s interruption",
  async (reason) => {
    let resume!: (value: unknown) => void;
    auth.mockReturnValueOnce(
      new Promise((resolve) => {
        resume = resolve;
      }),
    );
    render(view());
    start();
    await advance(5000);
    expect(auth).toHaveBeenCalledOnce();
    if (reason === "hidden") fireEvent(window, new Event("pagehide"));
    if (reason === "slow") await advance(2000);
    await act(async () => resume(authResult(reason === "staff" ? "someone else" : "demo")));
    expect(screen.getByText(/Deletion cancelled/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  },
);

it("keeps a cancellation for the next verified view when a native leave prompt restores focus", async () => {
  const mounted = render(view());
  start();
  fireEvent(window, new Event("beforeunload"));
  fireEvent(window, new Event("focus"));
  mounted.rerender(view({ enabled: false }));
  mounted.rerender(view());
  fireEvent(window, new Event("pagehide"));
  mounted.unmount();
  await advance(10000);
  render(view());
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.getByText(/Deletion cancelled/)).toBeTruthy();
  expect(sessionStorage.length).toBe(0);
});

it("reads a lost response by receipt, with no automatic second mutation", async () => {
  fetch.mockRejectedValueOnce(Error("lost")).mockResolvedValueOnce(ok({ revision: 7, replayed: true }));
  render(view());
  start();
  await advance(5000);
  const [cmd, check] = sent();
  expect(cmd).toEqual({
    action: "remove_and_convert",
    event_id: event.id,
    function_id: original.id,
    revision: 6,
    proof,
    request_id: expect.any(String),
  });
  expect(check).toEqual({ action: "removal_result", event_id: event.id, reference_id: cmd.request_id });
  for (const body of [cmd, check]) expect(parseReservationCommand(body)).toEqual(body);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(onChanged).toHaveBeenCalledWith(true, 7);
  expect(screen.getByText(/Function deleted/)).toBeTruthy();
  expect(sessionStorage.length).toBe(0);
});

it("on return only the original staff member can check a sent request", async () => {
  fetch.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(ok({ revision: 7, replayed: true }));
  const mounted = render(view());
  start();
  await advance(5000);
  const [cmd] = sent();
  expect(Object.values(sessionStorage)).toEqual([cmd.request_id]);
  mounted.unmount();
  const other = render(
    view({ session: { ...session, staff: { ...session.staff, id: crypto.randomUUID() } } }),
  );
  await advance(500);
  expect(fetch).toHaveBeenCalledOnce();
  other.unmount();
  render(view());
  await advance(500);
  expect(sent().map((c) => c.action)).toEqual(["remove_and_convert", "removal_result"]);
  expect(screen.getByText(/Function deleted/)).toBeTruthy();
  expect(sessionStorage.length).toBe(0);
});

it("shows an uncertain result until the rep can check the receipt again", async () => {
  fetch
    .mockRejectedValueOnce(Error("lost"))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(ok({ committed: false }));
  const mounted = render(view());
  start();
  await advance(5000);
  expect(screen.getByText(/Couldn’t verify the deletion/)).toBeTruthy();
  const refreshed = vi.fn();
  mounted.rerender(view({ onChanged: refreshed }));
  await advance(500);
  expect(fetch).toHaveBeenCalledTimes(2);
  click("Check result");
  await advance(10);
  expect(screen.getByText(/No deletion was recorded/)).toBeTruthy();
  expect(refreshed).toHaveBeenCalledWith(false, undefined);
  expect(onChanged).not.toHaveBeenCalled();
  expect(sent().map((c) => c.action)).toEqual(["remove_and_convert", "removal_result", "removal_result"]);
});

it.each(["editor", "return"])("recovers with an unavailable Booking list on %s", async (source) => {
  fetch
    .mockRejectedValueOnce(Error("lost"))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(ok({ revision: 7, replayed: true }));
  const mounted = render(view());
  start();
  await advance(5000);
  const [command, lookup] = sent();
  expect(Object.values(sessionStorage)).toEqual([command.request_id]);

  // The committed deletion invalidated the old revision used to read Booking.
  const stale = view({ enabled: false, plan: undefined }, { disabled: true, availability: { data: null } });
  if (source === "editor") {
    mounted.rerender(stale);
    expect(fetch).toHaveBeenCalledTimes(2);
    click("Check result");
  } else {
    mounted.unmount();
    render(stale);
  }
  await advance(10);
  expect(sent()).toEqual([command, lookup, lookup]);
  expect(onChanged).toHaveBeenCalledWith(true, 7);
  expect(screen.getByText(/Function deleted/)).toBeTruthy();
  expect(sessionStorage.length).toBe(0);
});

it("waits for verified staff if the deletion response is lost during an access check", async () => {
  let lose!: (error: Error) => void;
  const response = new Promise((_, reject) => {
    lose = reject;
  });
  fetch.mockReturnValueOnce(response).mockResolvedValueOnce(ok({ revision: 7, replayed: true }));
  const mounted = render(privateView(true));
  start();
  await advance(5000);
  mounted.rerender(privateView(false));
  await act(async () => lose(Error("lost")));
  expect(fetch).toHaveBeenCalledOnce();
  expect(Object.values(sessionStorage)).toEqual([sent()[0].request_id]);
  mounted.rerender(privateView(true));
  await advance(10);
  expect(sent().map((c) => c.action)).toEqual(["remove_and_convert", "removal_result"]);
  expect(onChanged).toHaveBeenCalledWith(true, 7);
});

it("rechecks staff once per denied receipt and waits for the rep to retry", async () => {
  fetch
    .mockRejectedValueOnce(Error("lost"))
    .mockResolvedValueOnce({ status: 403 })
    .mockResolvedValueOnce({ status: 401 })
    .mockResolvedValueOnce(ok({ revision: 7, replayed: true }));
  const mounted = render(privateView(true));
  start();
  await advance(5000);
  const [command, lookup] = sent();
  for (const attempt of [1, 2]) {
    expect(recheck).toHaveBeenCalledTimes(attempt);
    mounted.rerender(privateView(false));
    mounted.rerender(privateView(true));
    await advance(10);
    expect(fetch).toHaveBeenCalledTimes(attempt + 1);
    expect(Object.values(sessionStorage)).toEqual([command.request_id]);
    expect(onChanged).not.toHaveBeenCalled();
    click("Check result");
    await advance(10);
  }
  expect(recheck).toHaveBeenCalledTimes(2);
  expect(sent()).toEqual([command, lookup, lookup, lookup]);
  expect(onChanged).toHaveBeenCalledWith(true, 7);
  expect(sessionStorage.length).toBe(0);
});

it("hides stale availability and reservation actions behind the editor and after Back", async () => {
  fetch
    .mockRejectedValueOnce(Error("lost"))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(ok({ committed: false }));
  const slot = { holder: "Demo", start: "2027-02-12T10:30:00Z", end: "2027-02-12T14:30:00Z" };
  render(
    view(
      {},
      {
        availability: {
          data: {
            [original.id]: { "Blue House": { kind: "available" } },
            [held.id]: { "Blue House": { kind: "held_here", ...slot } },
          },
          actions: { [original.id]: "hold", [held.id]: "release_hold" },
          onAction: vi.fn(),
          refresh: vi.fn(),
        },
      },
    ),
  );
  screen.getByText("Available");
  screen.getByRole("button", { name: "Hold date" });
  screen.getByRole("button", { name: "Release hold" });
  start();
  await advance(5000);
  expect(screen.queryByText("Available")).toBeNull();
  click("Back");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText(/Available|Held for this event/)).toBeNull();
  expect(screen.queryByRole("button", { name: /Hold date|Release hold/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Refresh availability" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: /Edit Farewell/ }).hasAttribute("disabled")).toBe(true);
  click("Check result");
  await advance(10);
  expect(onChanged).toHaveBeenCalledWith(false, undefined);
  expect(sent().map((c) => c.action)).toEqual(["remove_and_convert", "removal_result", "removal_result"]);
});

it("never downgrades lost coverage to an ordinary delete from an open sheet", async () => {
  const mounted = render(view());
  const sheet = review();
  expect(sheet.getByRole("button", { name: "Delete" })).toBeTruthy();
  mounted.rerender(view({ plan: undefined }));
  expect(screen.queryByRole("dialog", { name: "Delete Farewell?" })).toBeNull();
  await advance(5000);
  expect(fetch).not.toHaveBeenCalled();
});
