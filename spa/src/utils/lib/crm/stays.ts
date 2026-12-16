import { CrmInputError, parseStay, type StayInput } from "./contracts";

export type StayDraft = { key: string } & Record<keyof StayInput, string>;
export type StayAnswer = "yes" | "no" | "unsure" | null;

export function stayDraft(row?: StayInput, key: string = crypto.randomUUID()): StayDraft {
  return {
    key,
    property: row?.property ?? "",
    guest_count: row?.guest_count?.toString() ?? "",
    arrival_date: row?.arrival_date ?? "",
    arrival_time: row?.arrival_time?.slice(0, 5) ?? "",
    departure_date: row?.departure_date ?? "",
    departure_time: row?.departure_time?.slice(0, 5) ?? "",
    notes: row?.notes ?? "",
  };
}

// Empty editor rows never become requests. Keep a real zero distinct from an unanswered count.
export function stayInput({ key, ...fields }: StayDraft): StayInput | null {
  if (!Object.values(fields).some((v) => v.trim())) return null;
  const count = fields.guest_count.trim();
  if (count && !/^\d+$/.test(count)) throw new CrmInputError("guest_count");
  return parseStay({ ...fields, guest_count: count ? Number(count) : null });
}

export function requestedStays(answer: StayAnswer, stays: readonly StayDraft[]) {
  return answer === "yes" ? stays : [];
}

export function stayLabel(stay: StayDraft) {
  const guests = stay.guest_count.trim();
  return [
    stay.property.trim() || "Property pending",
    guests ? Number(guests) + (Number(guests) === 1 ? " guest" : " guests") : "Guests pending",
  ].join(" · ");
}

export function stayWhen(date: string, time: string) {
  const day =
    date &&
    new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  const hour = Number(time.slice(0, 2));
  const clock = time && (hour % 12 || 12) + time.slice(2, 5) + (hour < 12 ? " am" : " pm");
  return [day, clock].filter(Boolean).join(" · ");
}
