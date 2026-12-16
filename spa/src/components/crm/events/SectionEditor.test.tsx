// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { stubDialog } from "../ui/stubDialog";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { SectionEditor } from "./SectionEditor";

afterEach(cleanup);
const event = {
  id: crypto.randomUUID(),
  revision: 4,
  channel: "call",
  received_on: "2026-12-17",
  contacts: [{ id: crypto.randomUUID(), person: { full_name: "Reena", phone_e164: "+919876543210" } }],
  functions: [{ id: crypto.randomUUID(), name: "Wedding" }],
} as EventRecord;

it("isolates unsaved fields and keeps the contact draft through failure and a stale reply", async () => {
  stubDialog();
  const save = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce("stale");
  const onReload = vi.fn();
  const onDismiss = vi.fn();
  const props = { event, save, onReload, onDismiss, FunctionEditor: () => null };
  const { unmount } = render(<SectionEditor {...props} section="contact" />);
  const name = screen.getByLabelText("Full name") as HTMLInputElement;
  fireEvent.change(name, { target: { value: "New name" } });
  const button = screen.getByText("Save changes");
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByRole("alert");
  expect(save).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ child_id: event.contacts[0].id, revision: 4, full_name: "New name" }),
  );
  expect(name.value).toBe("New name");
  fireEvent.click(button);
  await screen.findByText("Discard edits and reload");
  expect(onReload).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Cancel"));
  expect(onDismiss).toHaveBeenCalledOnce();
  unmount();
  render(<SectionEditor {...props} section="contact" />);
  expect(screen.getByDisplayValue("Reena")).toBeTruthy();
});

it("sends only inquiry fields and reloads once the update has committed", async () => {
  stubDialog();
  const save = vi.fn().mockResolvedValue("saved");
  const onReload = vi.fn();
  render(
    <SectionEditor
      section="inquiry"
      event={event}
      save={save}
      onReload={onReload}
      onDismiss={vi.fn()}
      FunctionEditor={() => null}
    />,
  );
  fireEvent.change(screen.getByLabelText("Referral source"), { target: { value: " Friend " } });
  fireEvent.click(screen.getByText("Save changes"));
  await vi.waitFor(() => expect(onReload).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith({
    section: "inquiry",
    eventId: event.id,
    revision: 4,
    received_on: "2026-12-17",
    channel: "call",
    referral_source: "Friend",
    form_number: null,
    bride_name: null,
    notes: null,
  });
});
