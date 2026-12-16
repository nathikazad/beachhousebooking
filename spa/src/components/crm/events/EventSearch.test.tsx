// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { listSearchContacts } from "../../../utils/lib/crm/searchContacts";
import { EventsView } from "./EventsView";
import { NoSearchMatches, useEventSearch } from "./EventSearch";

const session = vi.hoisted(() => ({ client: {}, staff: { id: "a" }, listVersion: 0, recheck: vi.fn() }));
vi.mock("../../../utils/lib/crm/timeline", () => ({
  listTimeline: async () => [{ id: "one" }, { id: "two" }],
}));
vi.mock("../session", () => ({ useCrmSession: () => session }));
vi.mock("../../../utils/lib/crm/searchContacts", () => ({ listSearchContacts: vi.fn() }));

const read = vi.mocked(listSearchContacts);
const link = {
  id: "1",
  event_id: "one",
  is_primary: false,
  person: { full_name: "Ravi Kumar", phone_e164: "+919123456780" },
};

function List() {
  const search = useEventSearch();
  return (
    <>
      {search.controls}
      {search.failed && <button onClick={search.retry}>Retry</button>}
      {search.active && search.events?.length === 0 && <NoSearchMatches clear={search.clear} />}
      {search.events?.map(({ id }) => <span key={id}>{id}</span>)}
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  read.mockReset();
  session.listVersion = 0;
  session.recheck.mockReset();
});

it("loads only on search, handles no matches and resets without dropping focus", async () => {
  read.mockResolvedValue([link]);
  render(<List />, { wrapper: EventsView });
  const input = screen.getByRole("searchbox", { name: "Search name or phone" });
  expect(read).not.toHaveBeenCalled();
  await userEvent.type(input, "raVi");
  expect(screen.getByText("one")).toBeTruthy();
  expect(screen.queryByText("two")).toBeNull();
  await userEvent.type(input, "n");
  expect(screen.getByText("No matching events")).toBeTruthy();
  expect(read).toHaveBeenCalledOnce();
  expect(session.recheck).not.toHaveBeenCalled();
  await userEvent.click(screen.getByText("Reset search"));
  expect(document.activeElement).toBe(input);
  expect(await screen.findByText("two")).toBeTruthy();
  await userEvent.type(input, "9123{Escape}");
  expect(screen.getByDisplayValue("")).toBe(input);
});

it("preserves text across details in this staff tree only and writes no browser storage", async () => {
  const storage = vi.spyOn(Storage.prototype, "setItem");
  read.mockResolvedValue([link]);
  const view = render(
    <EventsView>
      <List />
    </EventsView>,
  );
  await userEvent.type(screen.getByRole("searchbox"), "+91 9123");
  view.rerender(<EventsView>Details</EventsView>);
  view.rerender(
    <EventsView>
      <List />
    </EventsView>,
  );
  await screen.findByText("one");
  expect(screen.getByDisplayValue("+91 9123")).toBeTruthy();
  expect(screen.queryByText("two")).toBeNull();
  expect(storage).not.toHaveBeenCalled();
  view.rerender(
    <EventsView key="anotherStaff">
      <List />
    </EventsView>,
  );
  expect(screen.getByDisplayValue("")).toBeTruthy();
  expect(await screen.findByText("two")).toBeTruthy();
});

it("ignores a cleared pending read, retries failures and applies a focus refresh to the current text", async () => {
  let finish!: (value: (typeof link)[]) => void;
  read
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValueOnce([link])
    .mockResolvedValueOnce([{ ...link, event_id: "two" }]);
  const view = render(<List />, { wrapper: EventsView });
  const input = screen.getByRole("searchbox");
  await userEvent.type(input, "wrong");
  expect(screen.queryByText("No matching events")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
  await userEvent.type(input, "ravi");
  expect(screen.queryByText("No matching events")).toBeNull();
  await userEvent.click(screen.getByText("Retry"));
  await screen.findByText("one");
  session.listVersion++;
  view.rerender(<List />);
  await screen.findByText("two");
  await act(async () => finish([link]));
  expect(screen.queryByText("one")).toBeNull();
  expect(screen.getByDisplayValue("ravi")).toBe(input);
});

it("cancels a superseded read but still rechecks a late access denial", async () => {
  let deny!: (error: unknown) => void;
  read.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        deny = reject;
      }),
  );
  render(<List />, { wrapper: EventsView });
  await userEvent.type(screen.getByRole("searchbox"), "Ravi");
  const signal = read.mock.calls[0][2];
  await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(signal?.aborted).toBe(true);
  await act(async () => deny({ code: "42501" }));
  expect(session.recheck).toHaveBeenCalledOnce();
  expect(screen.queryByText("Retry")).toBeNull();
});
