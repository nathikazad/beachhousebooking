import { array, InferType, mixed, object, string } from "yup";
import type { CrmRows } from "./database.types";

export const VENUES = [
  "Blue House",
  "Glass House",
  "Annex",
  "Meadow Lane",
  "Le Chalet",
  "Villa Armati",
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
const choices = object({
  venues: array(mixed<Venue>().oneOf(VENUES).required())
    .required()
    .max(VENUES.length)
    .test("unique", "Repeated venue", (items) => new Set(items).size === items.length)
    // Applied after strict validation, to give every selection a stable retry fingerprint.
    .transform((items: Venue[]) => VENUES.filter((venue) => items.includes(venue))),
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
