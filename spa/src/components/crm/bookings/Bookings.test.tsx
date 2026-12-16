// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import type { Session } from "../follow-ups/model";
import { stubDialog } from "../ui/stubDialog";
import { Bookings } from "./Bookings";

const session = {
  staff: { id: "a", auth_user_id: "verified" },
  client: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "verified" }, access_token: "fixture" } } }),
    },
  },
  recheck: vi.fn(),
} as unknown as Session;
vi.mock("../session", () => ({ useCrmSession: () => session }));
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
const click = (label: string) => fireEvent.click(screen.getByRole("button", { name: label }));
function show() {
  stubDialog();
  const onChanged = vi.fn();
  render(
    <Bookings
      session={session}
      event={event}
      disabled={false}
      data={{ covered: ["r"], links: [] }}
      onChanged={onChanged}
    />,
  );
  click("Link existing booking");
  expect(screen.queryByText(/Reception/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Booking number"), { target: { value: "51" } });
  click("Check booking");
  return onChanged;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("requires explicit review and retries a lost response with the exact selection and request", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(preview))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(Response.json({ revision: 5 }));
  vi.stubGlobal("fetch", fetch);
  const saved = show();
  await screen.findByText("Blue House");
  screen.getByText("Confirmed");
  screen.getByText(/14 Feb 2027, 9:00 am/);
  expect(fetch).toHaveBeenCalledTimes(1);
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
