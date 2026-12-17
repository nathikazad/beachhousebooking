// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

const position = { staffId: "rep", id: "event", top: 125, offset: 20, month: "pending" };
const list = { key: "origin", url: location.origin + "/crm/events" };
const detail = { key: "detail", url: location.origin + "/crm/event?id=event&from=events" };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
  sessionStorage.clear();
});

it("uses the latest visit for Back and restoration when a failed write leaves an older bookmark readable", async () => {
  const { rememberPosition, openedFromEvents, takeTimelinePosition } = await import("./returnPosition");
  rememberPosition({ ...position, top: 900 }, { browserKey: "older" });
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  const navigation = { currentEntry: { ...list, index: 0 }, entries: () => [list, detail] };
  vi.stubGlobal("navigation", navigation);
  rememberPosition(position);
  navigation.currentEntry = { ...detail, index: 1 };
  expect(openedFromEvents("rep", "event")).toBe(true);
  navigation.currentEntry = { ...list, index: 0 };
  expect(takeTimelinePosition("rep")).toMatchObject(position);
});

it("recognizes the preceding list after reload, but not a replaced or different visit", async () => {
  const navigation = { currentEntry: { ...list, index: 0 }, entries: () => [list, detail] };
  vi.stubGlobal("navigation", navigation);
  const { rememberPosition } = await import("./returnPosition");
  rememberPosition(position);
  navigation.currentEntry = { ...detail, index: 1 };
  vi.resetModules();
  const { openedFromEvents } = await import("./returnPosition");
  expect(openedFromEvents("rep", "event")).toBe(true);
  expect(openedFromEvents("other", "event")).toBe(false);
  expect(openedFromEvents("rep", "other")).toBe(false);
  navigation.entries = () => [{ ...list, key: "different" }, detail];
  expect(openedFromEvents("rep", "event")).toBe(false);
  navigation.entries = () => [{ ...list, url: location.origin + "/crm" }, detail];
  expect(openedFromEvents("rep", "event")).toBe(false);
  navigation.currentEntry = { ...detail, index: 0 };
  navigation.entries = () => [detail];
  expect(openedFromEvents("rep", "event")).toBe(false);
});

it.each([undefined, {}])("trusts only a live handoff with navigation %j", async (navigation) => {
  vi.stubGlobal("navigation", navigation);
  const list = await import("./returnPosition");
  list.rememberPosition(position);
  expect(list.openedFromEvents("rep", "event")).toBe(true);
  expect(list.openedFromEvents("other", "event")).toBe(false);
  vi.resetModules();
  const pasted = await import("./returnPosition");
  expect(pasted.openedFromEvents("rep", "event")).toBe(false);
});

it("can return to the selected row even when session storage is disabled", async () => {
  vi.stubGlobal("navigation", undefined);
  vi.stubGlobal("sessionStorage", undefined);
  const list = await import("./returnPosition");
  list.rememberPosition(position);
  expect(list.openedFromEvents("rep", "event")).toBe(true);
  expect(list.takeTimelinePosition("other")).toBeUndefined();
  expect(list.takeTimelinePosition("rep")).toMatchObject(position);
  expect(list.openedFromEvents("rep", "event")).toBe(false);
});

it("keeps Today and Events independent and verifies the exact preceding Today entry after reload", async () => {
  const today = { key: "day", url: location.origin + "/crm" };
  const navigation = { currentEntry: { ...today, index: 0 }, entries: () => [today, detail] };
  vi.stubGlobal("navigation", navigation);
  const source = await import("./returnPosition");
  const visit = { staffId: "rep", eventId: "event", appointmentId: "evening", offset: 140 };
  source.rememberTodayVisit(visit);
  // Match the entry key so it is the list path alone that rules out Events.
  source.rememberPosition(position, { browserKey: today.key });
  navigation.currentEntry = { ...detail, index: 1 };
  vi.resetModules();
  const { openedFromToday, openedFromEvents, takeTodayVisit, takeTimelinePosition } = await import("./returnPosition");
  expect(openedFromToday("rep", "event", "evening")).toBe(true);
  expect(openedFromEvents("rep", "event")).toBe(false);
  expect(openedFromToday("rep", "event", "morning")).toBe(false);
  expect(openedFromToday("rep", "elsewhere", "evening")).toBe(false);
  expect(openedFromToday("other", "event", "evening")).toBe(false);
  navigation.entries = () => [{ ...today, key: "later" }, detail];
  expect(openedFromToday("rep", "event", "evening")).toBe(false);
  navigation.entries = () => [{ ...today, url: list.url }, detail];
  expect(openedFromToday("rep", "event", "evening")).toBe(false);
  expect(takeTodayVisit("other")).toBeUndefined();
  expect(takeTodayVisit("rep")).toMatchObject(visit);
  expect(takeTodayVisit("rep")).toBeUndefined();
  expect(takeTimelinePosition("rep")).toMatchObject(position);
});

it("does not trust a stored Today visit alone on browsers without navigation entries", async () => {
  vi.stubGlobal("navigation", undefined);
  const source = await import("./returnPosition");
  source.rememberTodayVisit({ staffId: "rep", eventId: "event", appointmentId: "evening", offset: 75 });
  expect(source.openedFromToday("rep", "event", "evening")).toBe(true);
  vi.resetModules();
  const pasted = await import("./returnPosition");
  expect(pasted.openedFromToday("rep", "event", "evening")).toBe(false);
});
