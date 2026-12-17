// @vitest-environment jsdom
import React, { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { editContacts, type ContactDraft } from "../../../utils/lib/crm/contactDraft";
import { parseContactChange } from "../../../utils/lib/crm/contacts";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { stubDialog } from "../ui/stubDialog";
import { EventContactsForm, RecipientPicker } from "./DraftContacts";
import { ContactSection } from "./SavedContacts";

beforeEach(() => stubDialog());
afterEach(cleanup);
const bride = {
  key: "one",
  full_name: "Meera",
  phone: "9888811482",
  relationship: "Bride",
  is_primary: true,
};
const planner = {
  key: "two",
  full_name: "Nisha",
  phone: "+919888811482",
  relationship: "Planner",
  is_primary: false,
};
const people = [bride, planner];
const reminders = [
  { key: "x", recipient_key: "two" },
  { key: "y", recipient_key: "one" },
  { key: "z", recipient_key: "two" },
];

it("preserves recipients through promotion and requires every move before unlink", () => {
  const promoted = editContacts(people, reminders, {
    kind: "save",
    person: { ...planner, is_primary: true },
  });
  expect(promoted.follow_ups).toBe(reminders);
  expect(promoted.contacts.map((c) => [c.key, c.is_primary])).toEqual([
    ["two", true],
    ["one", false],
  ]);
  const remove = { kind: "remove" as const, key: "two", recipients: { x: "one", z: "one" } };
  expect(() => editContacts(promoted.contacts, reminders, remove)).toThrow();
  expect(() => editContacts(people, reminders, { ...remove, recipients: { x: "one" } })).toThrow();
  expect(() => editContacts(people, reminders, { ...remove, recipients: { x: "one", z: "two" } })).toThrow();
  const next = editContacts(people, reminders, remove);
  expect(next.follow_ups.map((f) => f.recipient_key)).toEqual(["one", "one", "one"]);
  expect(next.follow_ups[1]).toBe(reminders[1]);
  expect(next.contacts).toEqual([bride]);
});

it("clears a match after identity changes and keeps it after role changes", () => {
  const person = { ...planner, existing_person_id: "person" };
  const change = (patch: Partial<ContactDraft>) =>
    editContacts([bride, person], reminders, { kind: "save", person: { ...person, ...patch } }).contacts[1];
  expect(change({ relationship: "Sibling" }).existing_person_id).toBe("person");
  expect(change({ phone: "9888811615" }).existing_person_id).toBeUndefined();
  expect(change({ full_name: "Someone else" }).existing_person_id).toBeUndefined();
});

const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
it("validates every additional mobile without submitting intake and cancels unsaved edits", async () => {
  const submitted = vi.fn();
  function Draft() {
    const [state, set] = useState<{ contacts: ContactDraft[]; follow_ups: typeof reminders }>({
      contacts: [bride],
      follow_ups: [],
    });
    return (
      <form onSubmit={submitted}>
        <EventContactsForm value={state} onChange={set} />
      </form>
    );
  }
  render(<Draft />);
  await click("+ Add contact");
  const editor = within(screen.getByRole("dialog"));
  await userEvent.type(editor.getByLabelText("Full name"), planner.full_name);
  await userEvent.type(editor.getByLabelText("Mobile number"), "123");
  await click("Save");
  expect(editor.getByText(/Indian mobile/)).toBeTruthy();
  await userEvent.clear(editor.getByLabelText("Mobile number"));
  await userEvent.type(editor.getByLabelText("Mobile number"), planner.phone);
  expect(editor.queryByLabelText("What are they handling?")).toBeNull();
  await userEvent.click(editor.getByLabelText("Relationship or role"));
  await userEvent.click(editor.getByRole("option", { name: "Other" }));
  await userEvent.type(editor.getByLabelText("Other role"), "Planner{Enter}");
  expect(screen.getByText(/Planner ·/)).toBeTruthy();
  await click("Edit Nisha");
  await userEvent.type(screen.getByLabelText("Full name"), " wrong");
  await click("Back");
  expect(screen.getByText("Nisha")).toBeTruthy();
  expect(submitted).not.toHaveBeenCalled();
});
it("commits only the chosen recipient on Done and discards inline additions on Back", async () => {
  const done = vi.fn(),
    cancel = vi.fn();
  render(<RecipientPicker contacts={people} value={bride.key} onBack={cancel} onDone={done} />);
  await click("Choose Nisha");
  expect(done).not.toHaveBeenCalled();
  await click("Done");
  expect(done).toHaveBeenCalledWith(people, "two");
  await click("+ Add contact");
  await userEvent.type(screen.getByLabelText("Full name"), "Anya");
  await userEvent.type(screen.getByLabelText("Mobile number"), "9888811615");
  await click("Save");
  expect(screen.getByRole("button", { name: "Choose Anya" }).getAttribute("aria-pressed")).toBe("true");
  await click("Back");
  expect(cancel).toHaveBeenCalledOnce();
  expect(done).toHaveBeenCalledOnce();
  expect(people[0]).toEqual(bride);
});

const record = {
  id: "event",
  revision: 4,
  contacts: people.map((c) => ({
    ...c,
    id: c.key,
    person_id: "person-" + c.key,
    person: { full_name: c.full_name, phone_e164: c.phone },
  })),
  follow_ups: [...reminders, { key: "done", recipient_key: "two" }].map((f) => ({
    id: f.key,
    action: "call",
    recipient_contact_id: f.recipient_key,
    due_at: "2027-01-12T12:00:00Z",
    note: f.key,
    completed_at: f.key === "done" ? "2027-01-12T13:00:00Z" : null,
  })),
} as unknown as EventRecord;

it("keeps calls separate from history and closes only one dialog per Escape", async () => {
  const save = vi.fn(),
    history = vi.fn();
  render(
    <ContactSection
      event={record}
      save={save}
      onChanged={vi.fn()}
      history={() => ({
        heading: null,
        row: (id) => ({
          shared: false,
          caption: null,
          button: <button onClick={() => history(id)}>History {id}</button>,
        }),
      })}
    />,
  );
  expect(screen.getByRole("link", { name: "Call Nisha" }).getAttribute("href")).toBe("tel:+919888811482");
  await click("History two");
  expect(history).toHaveBeenCalledWith("two");
  await click("Edit contacts");
  await click("Edit Meera");
  expect(screen.queryByText("Remove from event")).toBeNull();
  fireEvent(screen.getByRole("dialog", { name: "Edit contact" }), new Event("cancel", { cancelable: true }));
  expect(screen.getByRole("dialog", { name: "Event contacts" })).toBeTruthy();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit Meera" }));
  expect(save).not.toHaveBeenCalled();
});
it("sends only outstanding transfers and keeps the draft across an uncertain response", async () => {
  const save = vi.fn().mockRejectedValueOnce(Error()).mockResolvedValue({ revision: 5 }),
    changed = vi.fn();
  render(<ContactSection event={record} save={save} onChanged={changed} />);
  await click("Edit contacts");
  await click("Edit Nisha");
  await click("Remove from event");
  const options = screen.getAllByRole("combobox", { name: /Call/ });
  expect(options).toHaveLength(2);
  await userEvent.selectOptions(options[0], "one");
  await click(/Move follow-ups/);
  expect(save).not.toHaveBeenCalled();
  await userEvent.selectOptions(options[1], "one");
  await click(/Move follow-ups/);
  expect(screen.getByRole("alert").textContent).toContain("Couldn’t confirm");
  expect(changed).not.toHaveBeenCalled();
  await click(/Move follow-ups/);
  expect(save).toHaveBeenCalledWith({
    event_id: "event",
    revision: 4,
    operation: "unlink",
    contact_id: "two",
    moves: [
      { work_id: "x", recipient_id: "one" },
      { work_id: "z", recipient_id: "one" },
    ],
  });
  expect(changed).toHaveBeenCalledOnce();
});
it("pins the original revision during a refresh and requires a reload on conflict", async () => {
  const save = vi.fn().mockRejectedValue("stale"),
    changed = vi.fn();
  const view = render(<ContactSection event={record} save={save} onChanged={changed} />);
  await click("Edit contacts");
  await click("Edit Nisha");
  await click("Make primary");
  view.rerender(<ContactSection event={{ ...record, revision: 5 }} save={save} onChanged={changed} />);
  await click("Save");
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ revision: 4, contact_id: "two", make_primary: true }),
  );
  await click("Save");
  expect(save).toHaveBeenCalledOnce();
  await click("Reload event");
  expect(changed).toHaveBeenCalledOnce();
});

it("round-trips the reviewed candidate IDs and handles a vanished match", async () => {
  const matches = [
    { id: "aaaaaa10-1234-4234-8234-123456789abc", name: "Maya" },
    { id: "aaaaaa20-1234-4234-8234-123456789abc", name: "Maya" },
  ];
  const event = {
    ...record,
    id: crypto.randomUUID(),
    contacts: record.contacts.map((c, i) => (i ? c : { ...c, person_id: matches[0].id })),
  };
  const save = vi.fn().mockResolvedValueOnce({ matches }).mockResolvedValueOnce({ matches: [] });
  const changed = vi.fn();
  render(<ContactSection event={event} save={save} onChanged={changed} />);
  await click("Edit contacts");
  await click("+ Add contact");
  await userEvent.type(screen.getByLabelText("Full name"), "Maya");
  await userEvent.type(screen.getByLabelText("Mobile number"), bride.phone);
  await click("Save");
  expect(
    (screen.getByRole("button", { name: /Maya · aaaaaa1 · Already on event/ }) as HTMLButtonElement).disabled,
  ).toBe(true);
  await click(/Maya · aaaaaa2 · Use this person/);
  expect(parseContactChange(JSON.parse(JSON.stringify(save.mock.calls[1][0])))).toEqual({
    operation: "add",
    event_id: event.id,
    revision: 4,
    full_name: "Maya",
    phone: planner.phone,
    relationship: null,
    choice: { reviewed: matches, person_id: matches[1].id },
  });
  expect(screen.getByRole("alert").textContent).toContain("matches changed");
  expect(changed).not.toHaveBeenCalled();
});

it("distinguishes transfer recipients with the same name, shared number and common ID prefix", async () => {
  const event = {
    ...record,
    contacts: [
      ...record.contacts,
      ...["1", "2", "3"].map((suffix) => ({
        ...record.contacts[1],
        id: "aaaaaa" + suffix,
        person_id: "bbbbbb" + suffix,
        person: {
          ...record.contacts[1].person,
          full_name: "Maya",
          phone_e164: suffix === "3" ? "+919876543211" : planner.phone,
        },
      })),
    ],
  };
  render(<ContactSection event={event} save={vi.fn()} onChanged={vi.fn()} />);
  await click("Edit contacts");
  expect(screen.queryByText(/919876543211/)).toBeNull();
  expect(screen.getByRole("button", { name: "Edit Maya · aaaaaa1" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Edit Maya · aaaaaa2" })).toBeTruthy();
  await click("Edit Nisha");
  await click("Remove from event");
  const menu = within(screen.getAllByRole("combobox", { name: /Call/ })[0]);
  for (const label of [/aaaaaa1/, /aaaaaa2/, /9876543211/])
    expect(menu.getByRole("option", { name: label })).toBeTruthy();
});

it("does not report success after an uncertain write followed by a conflict", async () => {
  const save = vi.fn().mockRejectedValueOnce(Error()).mockRejectedValueOnce("stale");
  const changed = vi.fn();
  render(<ContactSection event={record} save={save} onChanged={changed} />);
  await click("Edit contacts");
  await click("Edit Nisha");
  expect(screen.queryByLabelText("What are they handling?")).toBeNull();
  await userEvent.type(screen.getByLabelText("Other role"), " assistant");
  await click("Save");
  await click("Save");
  const edit = expect.objectContaining({ relationship: "Planner assistant" });
  expect(save.mock.calls).toEqual([[edit], [edit]]);
  expect(screen.getByRole("alert").textContent).toContain("previous save");
  await click("Reload event");
  expect(changed).toHaveBeenCalledWith(false);
});
