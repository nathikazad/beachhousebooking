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
