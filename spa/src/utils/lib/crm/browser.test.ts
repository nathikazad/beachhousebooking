// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { crmBrowser, signInCrm, signOutCrm, storageKey, storedCrmSession } from "./browser";

const request = vi.fn<typeof fetch>();
function credentials(token: string) {
  return {
    user: { id: "staff-user" },
    access_token: token,
    refresh_token: "refresh-" + token,
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: "bearer",
  };
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://crm.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "fixture");
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("BroadcastChannel", undefined);
});

afterEach(async () => {
  await (await crmBrowser()).auth.stopAutoRefresh();
  localStorage.clear();
  request.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("persists an explicit sign-in and allows the SDK to rotate the active credential", async () => {
  const client = await crmBrowser();
  await client.auth.getSession();
  request.mockResolvedValueOnce(Response.json(credentials("first")));
  expect(await signInCrm(client, "fixture", "fixture")).toBeNull();
  expect(storedCrmSession()?.token).toBe("first");
  request.mockResolvedValueOnce(Response.json(credentials("second")));
  expect((await client.auth.refreshSession()).error).toBeNull();
  expect(storedCrmSession()?.token).toBe("second");
});

it.each(["logout", "other tab logout", "new login"])(
  "rejects a late SDK refresh after %s",
  async (scenario) => {
    const client = await crmBrowser();
    localStorage.setItem(storageKey, JSON.stringify(credentials("first")));
    let resolve!: (response: Response) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const refreshing = client.auth.refreshSession();
    await vi.waitFor(() => expect(resolve).toBeDefined());
    if (scenario === "logout") {
      request.mockResolvedValueOnce(new Response(null, { status: 204 }));
      signOutCrm(client);
      expect(request).toHaveBeenLastCalledWith(
        "https://crm.invalid/auth/v1/logout?scope=local",
        expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer first" }) }),
      );
    } else {
      localStorage.removeItem(storageKey);
    }
    expect(storedCrmSession()).toBeNull();
    if (scenario === "new login") localStorage.setItem(storageKey, JSON.stringify(credentials("new")));
    resolve(Response.json(credentials("late")));
    expect((await refreshing).data.session).toBeNull();
    expect(storedCrmSession()?.token).toBe(scenario === "new login" ? "new" : undefined);
  },
);
