import type { STAGES } from "./contracts";
import { staffLabel } from "./workspace";

const stages: Record<(typeof STAGES)[number], string> = {
  new_inquiry: "New",
  quote_sent: "Quote sent",
  lost: "Lost",
  converted: "Converted",
};

export function stageLabel(stage: string) {
  return stages[stage as keyof typeof stages] ?? stage;
}

export const channelLabels = { call: "Call", whatsapp: "WhatsApp", walk_in: "Walk-in", other: "Other" };
export const actionLabels = { call: "Call", send_quote: "Send quote", visit: "Visit", other: "Other" };

export function actionLabel(action: string) {
  return actionLabels[action as keyof typeof actionLabels] ?? action;
}

// Only show a staff reference when two people would otherwise look identical.
export function repLabels(team: { id: string; display_name: string }[]) {
  const names = new Map(team.map((rep) => [rep.id, staffLabel(rep.display_name)]));
  const seen = new Set<string>();
  const repeated = new Set<string>();
  names.forEach((name) => {
    const key = name.trim().toLowerCase();
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  });
  return (id: string) => {
    const name = names.get(id);
    if (!name) return "Staff unavailable";
    return repeated.has(name.trim().toLowerCase()) ? name + " · " + id.slice(-8) : name;
  };
}

type NamedPerson = { id: string; name: string };

// Use the same short reference everywhere in this review, even when IDs share a prefix.
export function reference(id: string, rows: { id: string }[]) {
  let length = 6;
  while (length < id.length && rows.some((row) => row.id !== id && row.id.startsWith(id.slice(0, length)))) {
    length++;
  }
  return id.slice(0, length);
}

export function personLabel(person: NamedPerson, people: NamedPerson[]) {
  const name = person.name.trim().toLowerCase();
  return people.some((p) => p.id !== person.id && p.name.trim().toLowerCase() === name)
    ? person.name + " · " + reference(person.id, people)
    : person.name;
}

// Disambiguate only repeated names. Even a full mobile can belong to
// several people, so fall back to a stable reference for those choices.
export function contactLabels(
  rows: { key: string; full_name: string; phone: string }[],
  format: "row" | "option" = "option",
) {
  const choices = rows.map((row) => ({ id: row.key, name: row.full_name, phone: row.phone }));
  const names = new Map<string, number>();
  for (const person of choices) {
    const name = person.name.trim().toLowerCase();
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  const labels = new Map(
    choices.map((person) => {
      const repeated = names.get(person.name.trim().toLowerCase())! > 1;
      if (!repeated) return [person.id, person.name] as const;
      // Rows already have a masked number. A select option has one line.
      const label = person.name + " · " + reference(person.id, choices);
      return [person.id, format === "row" ? label : label + " · " + person.phone] as const;
    }),
  );
  return (key: string) => labels.get(key)!;
}
