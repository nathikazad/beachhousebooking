// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { stubDialog } from "../ui/stubDialog";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { ContactSection } from "../contacts/SavedContacts";
import { SavedEventSummary } from "../intake/Review";
import { SectionEditor } from "./SectionEditor";

afterEach(cleanup);
const event = {
  id: crypto.randomUUID(),
  revision: 4,
  channel: "call",
  received_on: "2026-12-17",
  follow_ups: [],
  contacts: [
    {
      id: crypto.randomUUID(),
      is_primary: true,
      person: { full_name: "Reena", phone_e164: "+919876543210" },
    },
  ],
  functions: [{ id: crypto.randomUUID(), name: "Wedding" }],
} as unknown as EventRecord;

it("isolates unsaved fields and keeps the contact draft through failure and a stale reply", async () => {
  stubDialog();
  const save = vi.fn().mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce("stale");
  const onReload = vi.fn();
  const open = () => {
    const view = render(<ContactSection event={event} save={save} onChanged={onReload} />);
    fireEvent.click(screen.getByLabelText("Edit contacts"));
    fireEvent.click(screen.getByLabelText("Edit Reena"));
    return view;
  };
  const { unmount } = open();
  const name = screen.getByLabelText("Full name") as HTMLInputElement;
  fireEvent.change(name, { target: { value: "New name" } });
  const button = screen.getByText("Save");
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByRole("alert");
  expect(save).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ contact_id: event.contacts[0].id, revision: 4, full_name: "New name" }),
  );
  expect(name.value).toBe("New name");
  fireEvent.click(button);
  await screen.findByText("Reload event");
  expect(onReload).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByLabelText("Back").at(-1)!);
  expect(screen.queryByLabelText("Full name")).toBeNull();
  expect(screen.getByLabelText("Edit Reena")).toBeTruthy();
  unmount();
  open();
  expect(screen.getByDisplayValue("Reena")).toBeTruthy();
});

it("sends only inquiry fields and reloads once the update has committed", async () => {
  stubDialog();
  const save = vi.fn().mockResolvedValue("saved");
  const onReload = vi.fn();
  render(
    <SectionEditor section="inquiry" event={event} save={save} onReload={onReload} onDismiss={vi.fn()} />,
  );
  expect(screen.queryByLabelText("Notes")).toBeNull();
  fireEvent.click(screen.getByLabelText("Inquiry source"));
  fireEvent.click(screen.getByRole("option", { name: "Other" }));
  expect(screen.getByText("Save changes").hasAttribute("disabled")).toBe(true);
  fireEvent.change(screen.getByLabelText("Other source"), { target: { value: " Friend " } });
  fireEvent.click(screen.getByText("Save changes"));
  await vi.waitFor(() => expect(onReload).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith({
    section: "inquiry",
    eventId: event.id,
    revision: 4,
    received_on: "2026-12-17",
    channel: "other",
    referral_source: "Friend",
    form_number: null,
    bride_name: null,
  });
});

it("preserves the hidden reference when clearing the bride without editing a person", async () => {
  stubDialog();
  const save = vi.fn().mockResolvedValue("saved");
  const onReload = vi.fn();
  const saved = { ...event, bride_name: "Meera", form_number: "0008" };
  render(
    <SectionEditor section="inquiry" event={saved} save={save} onReload={onReload} onDismiss={vi.fn()} />,
  );
  fireEvent.change(screen.getByDisplayValue("Meera"), { target: { value: " " } });
  expect(screen.queryByDisplayValue("0008")).toBeNull();
  expect(screen.queryByLabelText(/form number/i)).toBeNull();
  fireEvent.click(screen.getByText("Save changes"));
  await vi.waitFor(() => expect(onReload).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      section: "inquiry",
      eventId: saved.id,
      bride_name: null,
      form_number: "0008",
    }),
  );
});

it.each([
  ["call", "Family friend"],
  ["whatsapp", "Google"],
  ["other", null],
  ["other", "Expo"],
] as const)("retains %s and %s when reselecting the same source and changing the date", async (channel, referral_source) => {
  stubDialog();
  const save = vi.fn().mockResolvedValue("saved");
  render(
    <SectionEditor
      section="inquiry"
      event={{ ...event, channel, referral_source }}
      save={save}
      onReload={vi.fn()}
      onDismiss={vi.fn()}
    />,
  );
  const trigger = screen.getByLabelText("Inquiry source");
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("option", { selected: true }));
  fireEvent.click(trigger);
  fireEvent.keyDown(trigger, { key: "Enter" });
  expect(screen.queryByRole("listbox")).toBeNull();
  if (channel === "other" && !referral_source)
    expect(screen.getByLabelText<HTMLInputElement>("Other source").required).toBe(false);
  if (channel === "call") expect(screen.getByText("Phone call · Family friend")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Date received"), { target: { value: "2026-12-14" } });
  fireEvent.click(screen.getByText("Save changes"));
  await vi.waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ channel, referral_source, received_on: "2026-12-14" }),
    ),
  );
});

it("shows the bride and receipt date without a legacy reference in event details", () => {
  const saved = {
    ...event,
    functions: [],
    form_number: "0008",
    bride_name: "Meera",
  };
  render(<SavedEventSummary event={saved} pricing={<span />} functions={null} services={null} />);
  expect(screen.getByText("Meera")).toBeTruthy();
  expect(screen.getByText("17 Dec 2026")).toBeTruthy();
  expect(screen.queryByText(/form number|0008/i)).toBeNull();
});
