import { array, InferType, mixed, object, string } from "yup";
import type { CrmRows } from "./database.types";

export const VENUES = [
  "Blue House",
  "Glass House",
  "Annex",
  "Meadow Lane",
  "Le Chalet",
  "Villa Armati",
  "Daffodil",
] as const;
export const SERVICES = [
  { key: "dj", label: "DJ" },
  { key: "kitchen", label: "Kitchen" },
  { key: "valet", label: "Valet parking" },
  { key: "beach_setup", label: "Beach setup" },
  { key: "stay_requested", label: "Overnight stay" },
] as const;
export const ANSWERS = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "unsure", label: "Unsure" },
] as const;

type Venue = (typeof VENUES)[number];
type Answer = (typeof ANSWERS)[number]["value"];
const answer = mixed<Answer>()
  .oneOf(ANSWERS.map((a) => a.value))
  .nullable()
  .defined();
export const venueChoices = array(mixed<Venue>().oneOf(VENUES).required())
  .required()
  .max(VENUES.length)
  .test("unique", "Repeated venue", (items) => !items || new Set(items).size === items.length)
  // Applied after strict validation, to give every selection a stable retry fingerprint.
  .transform((items: Venue[]) => VENUES.filter((venue) => items.includes(venue)));
const choices = object({
  venues: venueChoices,
  dj: answer,
  kitchen: answer,
  valet: answer,
  beach_setup: answer,
  stay_requested: answer,
  service_notes: string()
    .nullable()
    .defined()
    .transform((text) => text?.trim() || null),
})
  .noUnknown()
  .required();

export type FunctionChoices = InferType<typeof choices>;
// Never inject new fields into a legacy submission during retry.
export const optionalChoices = choices.optional().default(undefined);

export function functionChoices(row?: CrmRows["crm_function_choices"] | null): FunctionChoices {
  if (row) {
    const { function_id, ...value } = row;
    return choices.validateSync(value, { strict: true });
  }
  return {
    venues: [],
    dj: null,
    kitchen: null,
    valet: null,
    beach_setup: null,
    stay_requested: null,
    service_notes: null,
  };
}

type FunctionWithChoices = { name: string; choices?: FunctionChoices };
const list = new Intl.ListFormat("en-GB", { type: "conjunction" });

function shortLabel({ key, label }: (typeof SERVICES)[number]) {
  return key === "valet" ? "Valet" : label;
}

export function serviceLine(value?: FunctionChoices) {
  const requested = SERVICES.filter(({ key }) => value?.[key] === "yes");
  if (!requested.length) {
    return SERVICES.every(({ key }) => value?.[key] === "no") ? "No services requested" : "Services pending";
  }
  return list.format(
    requested.map((service, index) => {
      const name = shortLabel(service);
      return index === 0 ? name : name.toLowerCase();
    }),
  );
}

// Supply the same order as the cards so even repeated function names stay identifiable.
export function combinedServices(items: readonly FunctionWithChoices[]) {
  if (!items.length) return [];
  const counts = new Map<string, number>();
  const names = items.map((item) => item.name.trim().toLowerCase());
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const labels = items.map((item, i) =>
    counts.get(names[i]) === 1 ? item.name : `${item.name} (#${i + 1})`,
  );
  return SERVICES.map((service) => {
    const { key } = service;
    const named = (answer: Answer | null) =>
      labels.filter((_, i) => (items[i].choices?.[key] ?? null) === answer);
    const yes = named("yes");
    const unsure = named("unsure");
    const pending = named(null);
    const no = named("no");
    const total = items.length;
    function summary() {
      if (yes.length === total) {
        if (total === 1) return "Yes";
        if (total === 2) return "Both functions";
        return total === 3 ? "All three functions" : `All ${total} functions`;
      }
      if (pending.length === total) return "Not asked";
      if (unsure.length === total) return "Unsure";
      if (!pending.length && !unsure.length) {
        if (!yes.length) return "No";
        return yes.length === 1 ? yes[0] + " only" : list.format(yes);
      }
      return [
        yes.length && "Yes for " + list.format(yes),
        unsure.length && "Unsure for " + list.format(unsure),
        pending.length && "Not asked for " + list.format(pending),
        no.length && "No for " + list.format(no),
      ]
        .filter(Boolean)
        .join(" · ");
    }
    return { key, label: shortLabel(service), value: summary() };
  });
}
