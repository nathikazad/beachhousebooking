// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rememberRoute, useDirectSheetBack } from "./useDirectSheetBack";

const entry = { __N: true, key: "events", as: "/crm/events" };

beforeEach(() => {
  history.replaceState(entry, "", entry.as);
  vi.spyOn(history, "back").mockImplementation(() => {});
  vi.stubGlobal("navigation", {
    currentEntry: { index: 0 },
    entries: () => [{ url: location.href, sameDocument: true }],
  });
});
afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function useSheet() {
  const [open, setOpen] = useState(false);
  useDirectSheetBack(open, setOpen);
  return { open, setOpen };
}

it("keeps Back after a direct load in the current document and dismisses just the sheet", () => {
  const { result } = renderHook(useSheet);
  act(() => result.current.setOpen(true));
  expect(history.state).toEqual({ ...entry, crmSheet: expect.any(String) });
  expect(location.pathname).toBe(entry.as);
  history.replaceState(entry, "", entry.as);
  act(() => { window.dispatchEvent(new PopStateEvent("popstate", { state: entry })); });
  expect(result.current.open).toBe(false);
  expect(history.back).not.toHaveBeenCalled();
});

it("removes its temporary entry on Done but never pops another route", () => {
  const { result } = renderHook(useSheet);
  act(() => result.current.setOpen(true));
  act(() => result.current.setOpen(false));
  expect(history.back).toHaveBeenCalledOnce();
  act(() => result.current.setOpen(true));
  history.replaceState({ ...entry, key: "different" }, "", "/crm");
  act(() => result.current.setOpen(false));
  expect(history.back).toHaveBeenCalledOnce();
});

it("leaves in-app Back and Forward to the normal route guards", () => {
  vi.stubGlobal("navigation", {
    currentEntry: { index: 1 },
    entries: () => [{ url: new URL("/crm", location.href).href, sameDocument: true }],
  });
  const { result } = renderHook(useSheet);
  act(() => result.current.setOpen(true));
  expect(history.state).toEqual(entry);
  act(() => result.current.setOpen(false));
  expect(history.back).not.toHaveBeenCalled();
});

it("retains the detail ahead of a directly opened list, even when Forward is used in the sheet", () => {
  const go = vi.spyOn(history, "go").mockImplementation(() => {});
  const currentEntry = { index: 0 };
  vi.stubGlobal("navigation", {
    currentEntry,
    entries: () => [
      { url: location.href, sameDocument: true },
      { url: new URL("/crm/event?id=1", location.href).href, sameDocument: true },
    ],
  });
  const { result } = renderHook(useSheet);
  act(() => result.current.setOpen(true));
  expect(history.state).toEqual(entry);
  act(() => result.current.setOpen(false));
  expect(history.back).not.toHaveBeenCalled();
  act(() => result.current.setOpen(true));
  const restore = rememberRoute();
  currentEntry.index = 1;
  restore();
  expect(go).toHaveBeenCalledWith(-1);
  currentEntry.index = 0;
  restore();
  expect(go).toHaveBeenCalledOnce();
});

it("preserves an unknown history stack without the Navigation API", () => {
  vi.stubGlobal("navigation", undefined);
  vi.spyOn(history, "length", "get").mockReturnValue(2);
  const { result } = renderHook(useSheet);
  act(() => result.current.setOpen(true));
  expect(history.state).toEqual(entry);
  act(() => result.current.setOpen(false));
  expect(history.back).not.toHaveBeenCalled();
});
