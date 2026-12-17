// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { functionDraft } from "../../../utils/lib/crm/functions";
import { newIntake } from "../../../utils/lib/crm/intake";
import { newContact } from "../../../utils/lib/crm/contactDraft";
import { PaperChecks, visibleChecks, type PaperCheck } from "./PaperChecks";
import { EventReview } from "./Review";

afterEach(cleanup);

it("shows every incomplete contact, missing inquiry and unnamed function before lookup", () => {
  const draft = newIntake(new Date(), crypto.randomUUID());
  draft.channel = null;
  draft.received_on = "";
  draft.contacts.push({ ...newContact(), full_name: "Planner", phone: "123" }, newContact());
  draft.functions.push(functionDraft());
  render(<EventReview value={draft} />);
  expect(screen.getAllByText("Mobile number required")).toHaveLength(2);
  expect(screen.getByText("Invalid mobile number")).toBeTruthy();
  expect(screen.getByText("Function name required")).toBeTruthy();
  expect(screen.getByText("Date required")).toBeTruthy();
  expect(screen.getByText("Channel required")).toBeTruthy();
});

it("checks individual paper fields by source row through edits, reordering, removal, Undo and retakes", () => {
  const draft = newIntake(new Date(), crypto.randomUUID());
  const person = { ...newContact(), full_name: "Planner" };
  draft.contacts.unshift(person);
  const wedding = { ...functionDraft(), name: "Wedding" };
  draft.functions.push(functionDraft(), wedding);
  const items: PaperCheck[] = [
    {
      id: "a",
      group: "Contact 2",
      subject: { kind: "contact", key: person.key },
      field: "Mobile",
      raw: "123?",
      side: "front",
      uncertain: true,
    },
    {
      id: "b",
      group: "Stay 1",
      subject: { kind: "function", key: wedding.key },
      field: "Arrival",
      raw: "12/5",
      side: "back",
      uncertain: true,
    },
  ];
  const onCheck = vi.fn();
  const onView = vi.fn();
  const show = (checked: string[], changed = false) => (
    <PaperChecks
      items={visibleChecks(items, draft)}
      checked={new Set(checked)}
      onCheck={onCheck}
      onView={onView}
      changed={changed}
    />
  );
  const view = render(show([]));
  fireEvent.click(screen.getByText("2 items to check"));
  fireEvent.click(screen.getByText("View back page"));
  expect(onView).toHaveBeenCalledWith("back");
  expect(onCheck).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Checked Contact 2 · Planner · Mobile"));
  expect(onCheck).toHaveBeenCalledWith("a", true);
  draft.contacts.reverse();
  draft.functions.reverse();
  wedding.name = "Reception";
  view.rerender(show(["a"]));
  expect(screen.getByText("1 item to check")).toBeTruthy();
  expect(screen.getByLabelText("Checked Stay 1 · Reception · Arrival")).toBeTruthy();
  draft.functions.shift();
  view.rerender(show(["a"]));
  expect(screen.getByText("All items checked")).toBeTruthy();
  draft.functions.push(wedding);
  view.rerender(show(["a"], true));
  expect(screen.getByText("1 item to check")).toBeTruthy();
  expect(screen.getByText("Earlier back page")).toBeTruthy();
  expect(screen.queryByText("View back page")).toBeNull();
  expect(draft.contacts[1].phone).toBe("");
});
