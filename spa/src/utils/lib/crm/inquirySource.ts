import type { CreateEvent } from "./contracts";

export const sources = [
  "Google",
  "Walk-in",
  "WhatsApp",
  "Phone call",
  "Instagram",
  "Referral",
  "Other",
] as const;
type Source = (typeof sources)[number];
type Channel = CreateEvent["channel"];
const labels = { call: "Phone call", whatsapp: "WhatsApp", walk_in: "Walk-in", other: "Other" } as const;

// The draft flag distinguishes a newly chosen, unfinished Other from a
// historical "other" with no referral. Only the pair goes over the wire.
export type SourceDraft = {
  channel: Channel | null;
  referral_source: string | null;
  customSource?: boolean;
};

export function chooseSource(choice: Source): SourceDraft {
  switch (choice) {
    case "Phone call":
      return { channel: "call", referral_source: null };
    case "WhatsApp":
      return { channel: "whatsapp", referral_source: null };
    case "Walk-in":
      return { channel: "walk_in", referral_source: null };
    case "Other":
      return { channel: "other", referral_source: "", customSource: true };
    default:
      return { channel: "other", referral_source: choice };
  }
}

export function sourceChoice(value: SourceDraft): Source | null {
  if (!value.channel) return null;
  if (value.channel !== "other") return labels[value.channel];
  const text = value.referral_source;
  if (!value.customSource && (text === "Google" || text === "Instagram" || text === "Referral")) return text;
  return "Other";
}

export function validSource(value: SourceDraft) {
  return !!value.channel && (!value.customSource || !!value.referral_source?.trim());
}

export function sourceLabel({
  channel,
  referral_source,
}: {
  channel: string | null;
  referral_source: string | null;
}) {
  if (!channel) return "Inquiry source required";
  if (channel === "other" && referral_source) return referral_source;
  return [labels[channel as Channel] ?? channel, referral_source].filter(Boolean).join(" · ");
}
