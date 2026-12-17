// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import type { Session } from "../follow-ups/model";
import { stubDialog } from "../ui/stubDialog";
import { Bookings, dismissBookingDialog, useBookingLinks } from "./Bookings";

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
    { id: "a", display_name: "Arun" },
    { id: "b", display_name: "Bina" },
    { id: "c", display_name: "Chitra" },
  ],
}));
const event = {
  id: "event",
  revision: 4,
  stage: "new_inquiry",
  functions: [
    { id: "r", name: "Reception", event_date: "2027-02-12" },
    { id: "w", name: "Wedding", event_date: "2027-02-14" },
  ],
  contacts: [
    { id: "a", is_primary: true, person: { phone_e164: "+919000000103", full_name: "Demo Customer" } },
  ],
} as unknown as EventRecord;
const preview = {
  proof: "preview",
  converts: true,
  booking: {
    id: "51",
    status: "confirmed",
    name: "Demo Customer",
    phone: "9000000103",
    periods: [{ properties: ["bluehouse"], start: "2027-02-14T03:30:00Z", end: "2027-02-14T09:30:00Z" }],
  },
};
const link = {
  id: "51",
  verified_status: "preconfirmed",
  booking: preview.booking,
  functions: ["r", "w", "old"],
  names: { old: "Lunch" },
  current: ["r", "w"],
  covered: ["r"],
  retired: false,
};
const list = { links: [link], review: "first", covered: ["r"] };
const complete = { ...list, covered: ["r", "w"], links: [{ ...link, covered: ["r", "w"] }] };
const acknowledge = () => fireEvent.click(screen.getByRole("checkbox", { name: /I’ve reviewed/ }));
const click = (label: string) => fireEvent.click(screen.getByRole("button", { name: label }));
function openLink(covered = list.covered) {
  stubDialog();
  const onChanged = vi.fn();
  render(
    <Bookings
      session={session}
      event={event}
      disabled={false}
      data={{ ...list, links: [], covered }}
      onChanged={onChanged}
    />,
  );
  click("Link existing booking");
  return onChanged;
}
function show() {
  const onChanged = openLink();
  expect(screen.queryByText(/Reception/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Booking number"), { target: { value: "51" } });
  click("Check booking");
  return onChanged;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("explains the staff address and keeps missing and invalid references out of requests", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json(preview));
  vi.stubGlobal("fetch", fetch);
  openLink([]);
  const field = screen.getByRole("textbox", {
    name: "Booking number",
    description: /digits after \/booking\/.*address bar.*browser.*Logs/i,
  });
  const check = screen.getByRole("button", { name: "Check booking" });
  const wedding = screen.getByRole("checkbox", { name: /Wedding/ });
  fireEvent.click(wedding);
  expect(check).toHaveProperty("disabled", true);
  fireEvent.change(field, { target: { value: "051" } });
  screen.getByText(/positive number/);
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(check).toHaveProperty("disabled", true);
  fireEvent.change(field, { target: { value: "51" } });
  expect(check).toHaveProperty("disabled", false);
  for (const address of [
    location.origin + "/client?id=private",
    "https://other.example/protected/booking/51",
  ]) {
    fireEvent.paste(field, { clipboardData: { getData: () => address } });
    screen.getByRole("textbox", { description: /address.*browser.*Logs.*client link/i });
    expect(field).toHaveProperty("value", "");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(check).toHaveProperty("disabled", true);
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  }
  expect(getSession).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(wedding).toHaveProperty("checked", true);
  fireEvent.change(field, { target: { value: "51" } });
  expect(field.hasAttribute("aria-invalid")).toBe(false);
  fireEvent.click(check);
  await screen.findByText("Confirmed");
});

it("keeps typed separators and malformed numbers editable without joining their digits", async () => {
  const user = userEvent.setup();
  openLink();
  const field = screen.getByLabelText("Booking number");
  const check = screen.getByRole("button", { name: "Check booking" });
  await user.type(field, "5 1");
  expect(field).toHaveProperty("value", "5 1");
  expect(check).toHaveProperty("disabled", true);
  await user.paste("#51");
  expect(field).toHaveProperty("value", "#51");
  expect(check).toHaveProperty("disabled", true);
  await user.paste("9223372036854775808");
  screen.getByText(/number is too large/);
  expect(check).toHaveProperty("disabled", true);
  await user.paste("51");
  fireEvent.paste(field, { clipboardData: { getData: () => "" } });
  expect(field).toHaveProperty("value", "51");
  expect(check).toHaveProperty("disabled", false);
  await user.clear(field);
  await user.type(field, location.origin + "/client?id=51");
  await user.tab();
  expect(field).toHaveProperty("value", "");
  expect(check).toHaveProperty("disabled", true);
});

it("handles addresses inserted without a paste event and keeps server recovery available", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ kind: "unexpected" }, { status: 500 })));
  const saved = openLink();
  const field = screen.getByLabelText("Booking number");
  fireEvent.change(field, { target: { value: location.origin + "/client?id=private" } });
  expect(field).toHaveProperty("value", "");
  expect(field.getAttribute("aria-invalid")).toBe("true");
  fireEvent.change(field, { target: { value: location.origin + "/protected/booking/51" } });
  expect(field).toHaveProperty("value", "51");
  const address = location.origin + "/protected/booking/52?returnTo=%2Fprotected%2Flogs";
  fireEvent.input(field, { target: { value: "51" + address }, inputType: "insertText", data: address });
  expect(field).toHaveProperty("value", "52");
  click("Check booking");
  await screen.findByRole("alert");
  fireEvent.change(field, { target: { value: "53" } });
  click("Close and refresh event");
  expect(saved).toHaveBeenCalledWith(false);
});

it("replaces the whole field with only the pasted ID and keeps confirmation separate", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({ revision: 5, replayed: false }));
  vi.stubGlobal("fetch", fetch);
  const saved = openLink();
  const field = screen.getByLabelText("Booking number");
  fireEvent.change(field, { target: { value: "7" } });
  const address = location.origin + "/protected/booking/51?returnTo=%2Fprotected%2Flogs&searchText=private";
  expect(fireEvent.paste(field, { clipboardData: { getData: () => address } })).toBe(false);
  expect(field).toHaveProperty("value", "51");
  expect(fetch).not.toHaveBeenCalled();
  click("Check booking");
  await screen.findByText("Confirmed");
  expect(fetch).toHaveBeenCalledOnce();
  expect(saved).not.toHaveBeenCalled();
  acknowledge();
  click("Confirm link and convert");
  await waitFor(() => expect(saved).toHaveBeenCalledWith(true));
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [url, options] of fetch.mock.calls) {
    expect(url).toBe("/api/crm/booking-links");
    expect(options.body).not.toContain("private");
    expect(JSON.parse(options.body)).toMatchObject({ booking_id: "51", functions: ["w"] });
  }
});

it("requires explicit review and retries a lost response with the exact selection and request", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(preview))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(Response.json({ revision: 5, replayed: false }));
  vi.stubGlobal("fetch", fetch);
  const saved = show();
  await screen.findByText("Blue House");
  screen.getByText("Confirmed");
  screen.getByText(/14 Feb 2027, 9:00 am/);
  screen.getByText(/2\. Wedding .*14 Feb 2027/);
  click("Confirm link and convert");
  fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  expect(fetch).toHaveBeenCalledTimes(1);
  acknowledge();
  click("Confirm link and convert");
  await screen.findByText("Retry save");
  expect(saved).not.toHaveBeenCalled();
  click("Retry save");
  await waitFor(() => expect(saved).toHaveBeenCalledWith(true));
  expect(fetch.mock.calls[1][1].body).toEqual(fetch.mock.calls[2][1].body);
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    action: "link",
    functions: ["w"],
    booking_id: "51",
    proof: "preview",
  });
});

it("withdraws stale confirmation and retains the reference for a new check", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({ kind: "changed" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ kind: "denied" }, { status: 403 }));
  vi.stubGlobal("fetch", fetch);
  const saved = show();
  await screen.findByText("Confirmed");
  acknowledge();
  click("Confirm link and convert");
  await screen.findByText(/Booking changed/);
  expect(screen.queryByText("Confirmed")).toBeNull();
  expect((screen.getByLabelText("Booking number") as HTMLInputElement).value).toBe("51");
  click("Check booking");
  await screen.findByText(/verify staff access/);
  expect(session.recheck).toHaveBeenCalledOnce();
  expect(saved).not.toHaveBeenCalled();
});

it("keeps a failed live read distinct from an empty list and blocks linking", () => {
  const refresh = vi.fn();
  render(<Bookings session={session} event={event} disabled={false} data={null} onChanged={refresh} />);
  screen.getByText("Couldn’t check Booking.");
  expect(screen.queryByText("Link existing booking")).toBeNull();
  click("Refresh event");
  expect(refresh).toHaveBeenCalledWith(false);
});

it("rechecks denied access once and reads anew only on a new read version", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(Response.json(list));
  vi.stubGlobal("fetch", fetch);
  const { result, rerender } = renderHook(
    ({ version, listVersion }) =>
      useBookingLinks({ ...session, staff: { ...session.staff }, listVersion }, { ...event }, version),
    { initialProps: { version: 1, listVersion: 1 } },
  );
  await waitFor(() => expect(result.current).toBeNull());
  rerender({ version: 1, listVersion: 2 });
  expect(result.current).toBeNull();
  expect(getSession).toHaveBeenCalledOnce();
  expect(session.recheck).toHaveBeenCalledOnce();
  rerender({ version: 2, listVersion: 2 });
  expect(result.current).toBeUndefined();
  await waitFor(() => expect(result.current).toEqual(list));
});

function openConversion() {
  stubDialog();
  const onChanged = vi.fn();
  render(<Bookings event={event} session={session} disabled={false} data={complete} onChanged={onChanged} />);
  expect(screen.queryByText("Link existing booking")).toBeNull();
  click("Review conversion");
  acknowledge();
  click("Confirm conversion");
  return onChanged;
}

it("bounds authentication and never sends a late POST after timing out", async () => {
  vi.useFakeTimers();
  const slow = Promise.withResolvers<typeof auth>();
  getSession.mockReturnValueOnce(slow.promise);
  const fetch = vi.fn().mockResolvedValue(Response.json({ revision: 5, replayed: false }));
  vi.stubGlobal("fetch", fetch);
  const saved = openConversion();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15001);
  });
  screen.getByText(/request wasn’t sent/);
  await act(async () => slow.resolve(auth));
  expect(fetch).not.toHaveBeenCalled();
  vi.useRealTimers();
  acknowledge();
  click("Confirm conversion");
  await waitFor(() => expect(saved).toHaveBeenCalledWith(true));
  expect(fetch).toHaveBeenCalledOnce();
});

it("submits conversion once and provides a way out after a lost response", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockReturnValue(new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fetch);
  const saved = openConversion();
  fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15001);
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    action: "convert",
    review: "first",
    event_id: event.id,
    revision: 4,
    request_id: expect.any(String),
  });
  screen.getByText("Retry save");
  click("Close and refresh event");
  expect(saved).toHaveBeenCalledWith(false);
});

it("distinguishes current, invalid and past functions and releases just the reviewed booking", async () => {
  stubDialog();
  const fetch = vi.fn().mockResolvedValue(Response.json({ kind: "changed" }, { status: 409 }));
  vi.stubGlobal("fetch", fetch);
  const onChanged = vi.fn();
  const sameName = { ...event, functions: event.functions.map((row) => ({ ...row, name: "Wedding" })) };
  const past = { ...link, id: "52", current: [], covered: [], retired: true, booking: null };
  render(
    <Bookings
      event={sameName}
      session={session}
      disabled={false}
      data={{ ...list, links: [link, past] }}
      onChanged={onChanged}
    />,
  );
  screen.getByText(/Booking #52 · Previous link/);
  expect(screen.queryByText("Link existing booking")).toBeNull();
  expect(screen.queryByText("Review release of #52")).toBeNull();
  click("Review release of #51");
  const review = within(screen.getByRole("dialog"));
  review.getByText("Confirmed");
  review.getByText(/Verified as Preconfirmed/);
  review.getByText(/CRM can’t verify coverage/);
  review.getByText(/won’t change or cancel the reservation in Booking/);
  review.getByText(/Lunch · Removed/);
  expect(review.getByText("Covered").parentElement?.textContent).toMatch(/1\. Wedding .*12 Feb/);
  expect(review.getByText("Needs review").parentElement?.textContent).toMatch(/2\. Wedding .*14 Feb/);
  acknowledge();
  click("Confirm release");
  await review.findByText(/Booking changed/);
  expect(review.queryByText("Confirm release")).toBeNull();
  fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  expect(fetch).toHaveBeenCalledOnce();
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    action: "release",
    booking_id: "51",
    event_id: "event",
    revision: 4,
    review: "first",
    request_id: expect.any(String),
  });
  click("Refresh event");
  expect(onChanged).toHaveBeenCalledWith(false);
});

it("preserves the reopen draft across Back, Close and a changed review, requiring fresh consent", async () => {
  stubDialog();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ kind: "changed" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ revision: 5, replayed: false }));
  vi.stubGlobal("fetch", fetch);
  const onChanged = vi.fn();
  const props = { event: { ...event, stage: "converted" as const }, session, disabled: false, onChanged };
  const { rerender } = render(<Bookings {...props} data={list} />);
  click("Reopen event");
  const review = within(screen.getByRole("dialog"));
  review.getByText("Confirmed");
  review.getByText(/releases only the CRM links/);
  review.getByText(/Covered functions stay linked. Reservations in Booking won’t change/);
  const owner = await screen.findByRole("combobox", { name: /Event owner/ });
  acknowledge();
  fireEvent.change(owner, { target: { value: "b" } });
  expect(screen.getByRole("button", { name: "Reopen with follow-up" }).hasAttribute("disabled")).toBe(true);
  fireEvent.change(screen.getByLabelText(/Note/), { target: { value: "Keep this note" } });
  acknowledge();
  fireEvent.change(screen.getByRole("combobox", { name: /Assigned to/ }), { target: { value: "c" } });
  click("Reopen with follow-up");
  expect(getSession).not.toHaveBeenCalled();
  act(() => {
    dismissBookingDialog();
  });
  click("Close");
  expect(confirm).toHaveBeenCalledTimes(2);
  acknowledge();
  click("Reopen with follow-up");
  await screen.findByText(/Booking changed/);
  expect(screen.queryByText("Reopen with follow-up")).toBeNull();
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    action: "reopen",
    review: "first",
    owner: "b",
    item: { assignee_staff_id: "c", note: "Keep this note" },
  });
  click("Refresh event");
  expect(onChanged).toHaveBeenCalledWith(false);
  rerender(<Bookings {...props} data={{ ...list, review: "latest" }} />);
  click("Review updated event");
  await screen.findByDisplayValue("Keep this note");
  screen.getByDisplayValue("Bina");
  screen.getByDisplayValue("Chitra");
  click("Reopen with follow-up");
  expect(fetch).toHaveBeenCalledOnce();
  acknowledge();
  click("Reopen with follow-up");
  await waitFor(() => expect(onChanged).toHaveBeenLastCalledWith(true));
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    review: "latest",
    owner: "b",
    item: { assignee_staff_id: "c", note: "Keep this note" },
  });
});

it.each(["invalid", "unexpected"])("allows correction after a definite %s response", async (kind) => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(Response.json({ kind }, { status: kind === "invalid" ? 400 : 500 }));
  vi.stubGlobal("fetch", fetch);
  show();
  await screen.findByText("Confirmed");
  acknowledge();
  click("Confirm link and convert");
  await screen.findByRole("alert");
  expect(screen.queryByText("Retry save")).toBeNull();
  screen.getByDisplayValue("51");
  click("Close");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each(["link", "reopen"])(
  "pins the %s to the reviewed revision while a late Undo refresh overtakes authentication",
  async (action) => {
    stubDialog();
    const fetch = vi.fn();
    const saving = Promise.withResolvers<typeof auth>();
    const onChanged = vi.fn();
    const linking = action === "link";
    const original = linking ? event : { ...event, stage: "converted" as const };
    const data = linking ? { ...list, links: [] } : list;
    vi.stubGlobal("fetch", fetch);
    const { rerender } = render(
      <Bookings session={session} event={original} data={data} onChanged={onChanged} disabled={false} />,
    );
    if (linking) {
      fetch.mockResolvedValueOnce(Response.json(preview));
      click("Link existing booking");
      fireEvent.change(screen.getByLabelText("Booking number"), { target: { value: "51" } });
      click("Check booking");
      await screen.findByText("Confirmed");
    } else {
      click("Reopen event");
      const owner = await screen.findByRole("combobox", { name: /Event owner/ });
      fireEvent.change(owner, { target: { value: "b" } });
      fireEvent.change(screen.getByLabelText(/Note/), { target: { value: "Replace Wedding" } });
    }
    getSession.mockReturnValueOnce(saving.promise);
    fetch.mockResolvedValueOnce(Response.json({ kind: "stale" }, { status: 409 }));
    acknowledge();
    click(linking ? "Confirm link and convert" : "Reopen with follow-up");
    const refreshed = {
      ...original,
      revision: 5,
      functions: [{ ...original.functions[1], id: "restored" }, ...original.functions],
    };
    rerender(
      <Bookings
        session={{ ...session, staff: { ...session.staff }, listVersion: 2 }}
        event={refreshed}
        data={{ ...data, review: "after-undo" }}
        disabled={false}
        onChanged={onChanged}
      />,
    );
    expect(fetch).toHaveBeenCalledTimes(linking ? 1 : 0);
    await act(async () => saving.resolve(auth));
    const submissions = fetch.mock.calls.map(([, options]) => JSON.parse(options.body));
    expect(submissions.filter((command) => command.action === action)).toEqual([
      expect.objectContaining({
        event_id: event.id,
        revision: 4,
        ...(linking
          ? { proof: "preview", functions: ["w"], booking_id: "51" }
          : { review: "first", owner: "b", item: expect.objectContaining({ note: "Replace Wedding" }) }),
      }),
    ]);
    expect(onChanged).not.toHaveBeenCalled();
    screen.getByText(/This event changed/);
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
    expect(fetch).toHaveBeenCalledTimes(linking ? 2 : 1);
  },
);
