import { afterEach, describe, expect, it, vi } from "vitest";
import { asStaff, classifyCrmError, editNotes } from "./events.server";

const query = vi.fn();
vi.mock("../helper", () => ({
  withTransaction: (operation: (db: { query: typeof query }) => Promise<unknown>) => operation({ query }),
}));

describe("CRM route errors", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it.each([
    ["42501", "denied"],
    ["23503", "invalid"],
    ["CR004", "invalid"],
    ["CR001", "needs_follow_up"],
    ["CR002", "changed_retry"],
    ["CR003", "stale"],
    ["40P01", "retry"],
    ["55P03", "retry"],
    ["unrecognized", "unexpected"],
  ])("maps %s without leaking database details", (code, kind) => {
    expect(classifyCrmError({ code, detail: "sensitive" })).toEqual({ kind });
  });
  it("preserves validation paths", () => {
    expect(classifyCrmError({ code: "invalid_input", path: "contacts[1].phone" })).toEqual({
      kind: "invalid",
      path: "contacts[1].phone",
    });
  });
  it.each([
    [503, "retry"],
    [401, "denied"],
  ] as const)("distinguishes Auth %s", async (status, kind) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status, headers: { "Content-Type": "application/json" } })),
    );
    const result = await editNotes("test", crypto.randomUUID(), 1, "test").catch(classifyCrmError);
    expect(result).toEqual({ kind });
  });
});

describe("membership races", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    query.mockReset();
  });
  it.each(["actor", "assignment"])("distinguishes a revoked %s at the membership lock", async (kind) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ id: crypto.randomUUID() })),
    );
    const error = { code: "CR004" };
    query.mockResolvedValueOnce({}); // transaction claim
    if (kind === "actor") query.mockRejectedValueOnce(error);
    const operation = vi.fn().mockRejectedValue(error);
    expect(await asStaff("test", operation).catch(classifyCrmError)).toEqual({
      kind: kind === "actor" ? "denied" : "invalid",
    });
    expect(operation).toHaveBeenCalledTimes(kind === "actor" ? 0 : 1);
  });
});
