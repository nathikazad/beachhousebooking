import { expect, it } from "vitest";
import { incoming, savedExamples, weddings } from "./crm-chat-examples";

const participants = weddings.flat();
const saved = (fixture: string, id: number) => ({
  fixture,
  eventId: "event",
  contactId: "contact-" + id,
  personId: "person-" + id,
});

it("preserves all original worktree mappings when display names change", () => {
  const original = ["Meera Iyer", "Rohan Iyer", "Nisha Shah", "Asha Rao", "Leela Rao", "Dev Anand"];
  const rows = original.map(saved);
  const renamed = participants.map((p) => ({ ...p, name: "Same name" }));
  const examples = savedExamples(renamed, [...rows].reverse());
  expect(examples.map((p) => p.contactId)).toEqual(rows.map((row) => row.contactId));
  expect(examples.map((p) => p.personId)).toEqual(rows.map((row) => row.personId));
});

it("distinguishes identical names and phones and skips additions in an existing demo", () => {
  const [asha, leela] = weddings[1];
  const rows = [saved(asha.key, 1), saved(leela.key, 2)];
  const examples = savedExamples(
    [{ ...leela, name: asha.name }, { ...asha, key: "new" }, asha],
    rows,
  );
  expect(examples).toMatchObject([
    { contactId: "contact-2", personId: "person-2", conversation: leela.conversation },
    { contactId: "contact-1", personId: "person-1", conversation: asha.conversation },
  ]);
});

it("assigns distinct participant keys and message IDs even for identical messages in one minute", () => {
  expect(new Set(participants.map((p) => p.key)).size).toBe(participants.length);
  const messages = participants.flatMap((p) => p.conversation.messages);
  messages.push(incoming("16T11:04", "Hello"), incoming("16T11:04", "Hello"));
  expect(new Set(messages.map((m) => m.id)).size).toBe(messages.length);
});
