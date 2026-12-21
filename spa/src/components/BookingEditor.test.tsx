// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { DatePickerProps } from "rsuite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type BookingDB, defaultForm, type Event, Property } from "../utils/lib/bookingType";
import BookingEditor from "./BookingEditor";

const api = vi.hoisted(() => ({
  refreshLatestBookingHistory: vi.fn(),
  getBookingHistory: vi.fn(),
  getDateAvailability: vi.fn(),
  createBooking: vi.fn(),
  push: vi.fn(),
}));
vi.mock("../utils/serverCommunicator", () => api);
vi.mock("next/router", () => ({ useRouter: () => ({ push: api.push }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("./Properties", () => ({ default: () => null }));
vi.mock("./EventStaySwitch", () => ({ EventStaySwitch: () => null }));
vi.mock("./BookingTaxFields", () => ({ default: () => null }));
vi.mock("./ui/BaseModal", () => ({
  default: ({ openModal, onClose }: { openModal: boolean; onClose: () => void }) =>
    openModal ? <button type="button" onClick={onClose}>Keep editing</button> : null,
}));

// Keep both responsive forms and the real picker wrapper mounted. Simulate
// only RSuite's date selection, open/close and calendar panel events.
vi.mock("rsuite", () => ({
  Stack: ({ children }: React.PropsWithChildren) => children,
  DatePicker: (props: DatePickerProps) => (
    <input
      aria-label={String(props.placeholder)}
      value={props.value?.toISOString() ?? ""}
      readOnly={props.readOnly}
      onFocus={props.onOpen}
      onBlur={props.onClose}
      onChange={(e) => props.onChange?.(e.target.value ? new Date(e.target.value) : null, e)}
      onKeyDown={(e) => {
        if (e.key === "PageDown") props.onChangeCalendarDate?.(new Date(2031, 5, 10));
      }}
    />
  ),
}));

const start = "2030-06-03T06:00:00.000Z";
const end = "2030-06-04T06:00:00.000Z";
const employee = { id: "1", name: "Test" };
const booking: BookingDB = {
  ...defaultForm(), bookingId: 42, encodingVersion: 2, status: "Confirmed",
  client: { name: "Test Guest", phone: "9000000001" },
  properties: [Property.Bluehouse], startDateTime: start, endDateTime: end,
  createdDateTime: start, updatedDateTime: start, createdBy: employee, updatedBy: employee,
  totalCost: 10000, tax: 1800, afterTaxTotal: 11800, paid: 4000, outstanding: 7800,
  costs: [{ costId: 7, itemType: "tax", name: "GST", amount: 1800 }],
  payments: [{ paymentId: 6, paymentMethod: "Cash", amount: 4000, dateTime: start, details: { notes: "Paid" } }],
  securityDeposit: { originalSecurityAmount: 2000, amountReturned: 2000, dateReturned: end, paymentMethod: "Cash" },
};

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("scrollTo", vi.fn());
  api.getDateAvailability.mockResolvedValue({});
  api.createBooking.mockResolvedValue(42);
  api.push.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function open(current: BookingDB) {
  api.refreshLatestBookingHistory.mockResolvedValueOnce({ history: [current], historyCount: 2 });
  render(<BookingEditor bookingId={42} />);
  await screen.findAllByRole("button", { name: "Earlier booking version" });
}

const pickers = (label: string) => screen.getAllByLabelText<HTMLInputElement>(label);
const dates = (label: string) => pickers(label).map((input) => input.value);

it("reads availability only for the open picker and keeps draft dates through both layouts and history", async () => {
  await open(booking);
  expect(api.getDateAvailability).not.toHaveBeenCalled();
  const [phoneStart, desktopStart] = pickers("Start Date");
  await act(async () => { fireEvent.focus(phoneStart); });
  expect(api.getDateAvailability).toHaveBeenCalledOnce();
  expect(api.getDateAvailability).toHaveBeenLastCalledWith("Bluehouse", 6, 2030, undefined);
  await act(async () => { fireEvent.keyDown(phoneStart, { key: "PageDown" }); });
  expect(api.getDateAvailability).toHaveBeenLastCalledWith("Bluehouse", 6, 2031, undefined);
  fireEvent.blur(phoneStart);
  fireEvent.keyDown(desktopStart, { key: "PageDown" });

  const next = "2031-12-31T06:00:00.000Z";
  const explicitEnd = "2032-01-03T12:00:00.000Z";
  fireEvent.change(phoneStart, { target: { value: next } });
  expect(dates("Start Date")).toEqual([next, next]);
  expect(dates("End Date")).toEqual(["2032-01-01T06:00:00.000Z", "2032-01-01T06:00:00.000Z"]);
  fireEvent.change(pickers("End Date")[1], { target: { value: explicitEnd } });
  fireEvent.change(pickers("Date")[0], { target: { value: next } });
  fireEvent.change(pickers("Date returned")[1], { target: { value: "" } });
  expect(dates("Date returned")).toEqual(["", ""]);
  fireEvent.change(pickers("Date returned")[0], { target: { value: explicitEnd } });

  api.getBookingHistory.mockResolvedValueOnce([{ ...booking, encodingVersion: 1 }, booking]);
  fireEvent.click(screen.getAllByRole("button", { name: "Earlier booking version" })[1]);
  await screen.findAllByRole("button", { name: "Back to draft" });
  expect(dates("Start Date")).toEqual([start, start]);
  expect(dates("Date")).toEqual([start, start]);
  expect(pickers("Start Date")[0].readOnly).toBe(true);
  fireEvent.focus(pickers("Start Date")[0]);
  fireEvent.click(screen.getAllByRole("button", { name: "Back to draft" })[0]);
  expect(dates("Start Date")).toEqual([next, next]);
  expect(dates("End Date")).toEqual([explicitEnd, explicitEnd]);
  expect(dates("Date")).toEqual([next, next]);
  expect(dates("Date returned")).toEqual([explicitEnd, explicitEnd]);
  expect(api.getDateAvailability).toHaveBeenCalledTimes(2);
});

it("shares unsaved Event edits, discards added costs on Cancel and retains tax on a rename", async () => {
  const event: Event = {
    eventId: 9, eventName: "Welcome", startDateTime: start, endDateTime: end, numberOfGuests: 8,
    properties: [Property.Castle], notes: "", valetService: false, djService: false,
    kitchenService: false, overNightStay: false, overNightGuests: 0, markForDeletion: false,
    costs: [{ costId: 8, name: "Rent", amount: 10000, property: Property.Castle }], finalCost: 10000,
  };
  const current: BookingDB = { ...booking, bookingType: "Event", events: [event] };
  await open(current);
  expect(screen.getAllByText("Daffodil")).toHaveLength(2);
  expect(screen.queryByText("Castle")).toBeNull();
  fireEvent.click(screen.getAllByText(/^Welcome \(8\)/)[0]);
  fireEvent.change(screen.getAllByPlaceholderText("Event Name")[0], { target: { value: "Discard" } });
  expect(screen.getAllByDisplayValue("Discard")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "+ Add cost" }));
  fireEvent.click(screen.getAllByText("Cleaning")[1]);
  expect(screen.getAllByDisplayValue("Cleaning")).toHaveLength(2);
  fireEvent.click(screen.getAllByText("arrow_back")[1]);
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]);
  expect(event.costs).toHaveLength(1);

  fireEvent.click(screen.getAllByText(/^Welcome \(8\)/)[1]);
  expect(screen.queryByDisplayValue("Cleaning")).toBeNull();
  fireEvent.change(screen.getAllByPlaceholderText("Event Name")[1], { target: { value: "Reception" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Update" })[0]);
  await screen.findAllByText(/^Reception \(8\)/);
  expect(screen.getByText(/Outstanding: ₹7,800/)).toBeTruthy();
  expect(api.getDateAvailability).not.toHaveBeenCalled();
  api.push.mockRejectedValueOnce(new Error("Navigation failed"));
  fireEvent.click(screen.getAllByRole("button", { name: "Update" })[1]);
  const link = await screen.findByRole("link", { name: "Open booking" });
  expect(link.getAttribute("href")).toBe("/protected/booking/42");
  expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
  expect(api.createBooking).toHaveBeenCalledWith({
    ...current, events: [{ ...event, eventName: "Reception" }],
  }, 2);
});
