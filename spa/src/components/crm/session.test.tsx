// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import CrmApp, { useCrmSession } from "./session";
import { getCurrentStaff } from "../../utils/lib/crm/reads";
import { crmBrowser } from "../../utils/lib/crm/browser";

vi.mock("../../utils/lib/crm/browser", () => ({ crmBrowser: vi.fn(), storageKey: "test" }));
vi.mock("../../utils/lib/crm/reads", () => ({ getCurrentStaff: vi.fn() }));

const staff = { id: "staff-1", active: true, auth_user_id: "user", display_name: "Thejas" };
const session = { user: { id: "user" }, access_token: "fixture" };
let notify: (event: string, session: unknown) => void;
const auth = {
  onAuthStateChange(fn: typeof notify) {
    notify = fn;
    fn("INITIAL_SESSION", session);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  },
  getSession: vi.fn(),
  getUser: vi.fn(),
};
function Private() {
  const { staff } = useCrmSession();
  return <p>{staff.id}</p>;
}
function show() {
  render(
    <CrmApp>
      <Private />
    </CrmApp>,
  );
}
beforeEach(() => {
  vi.mocked(crmBrowser).mockResolvedValue({ auth } as never);
  auth.getSession.mockResolvedValue({ data: { session } });
  auth.getUser.mockResolvedValue({ data: { user: session.user } });
  vi.mocked(getCurrentStaff).mockResolvedValue(staff);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("requires a session before querying membership", async () => {
  auth.getSession.mockResolvedValue({ data: { session: null } });
  show();
  await screen.findByText("Sign in");
  expect(getCurrentStaff).not.toHaveBeenCalled();
});
it.each([null, { ...staff, active: false }, { ...staff, auth_user_id: "someone-else" }])(
  "rejects absent, inactive or mismatched membership",
  async (row) => {
    vi.mocked(getCurrentStaff).mockResolvedValue(row);
    show();
    await screen.findByText(/isn’t approved/);
    expect(screen.queryByText(staff.id)).toBeNull();
  },
);
it("distinguishes a failed lookup from denial, retries and rechecks on focus", async () => {
  vi.mocked(getCurrentStaff).mockRejectedValueOnce(Error());
  show();
  await screen.findByText(/Couldn’t verify/);
  await userEvent.click(screen.getByText("Try again"));
  await screen.findByText(staff.id);
  vi.mocked(getCurrentStaff).mockResolvedValue(null);
  window.dispatchEvent(new Event("focus"));
  await screen.findByText(/isn’t approved/);
  expect(screen.queryByText(staff.id)).toBeNull();
});
it("drops private views immediately and ignores an old response after logout", async () => {
  show();
  await screen.findByText(staff.id);
  let resolve!: (value: typeof staff) => void;
  vi.mocked(getCurrentStaff).mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  window.dispatchEvent(new Event("focus"));
  await waitFor(() => expect(resolve).toBeDefined());
  act(() => notify("SIGNED_OUT", null));
  expect(screen.queryByText(staff.id)).toBeNull();
  await act(async () => resolve(staff));
  expect(screen.getByText("Sign in")).toBeTruthy();
});
