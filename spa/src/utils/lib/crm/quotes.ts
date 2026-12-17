import { array, InferType, mixed, number, object, string } from "yup";

export const GST_LABELS = {
  extra: "Plus GST",
  extra_18: "18% GST extra",
  included: "GST included",
  none: "No GST",
};
export type Gst = keyof typeof GST_LABELS;
export function gstLabel(gst: Gst | null) {
  return gst === null ? "GST unknown" : GST_LABELS[gst];
}

const paise = number().integer().min(0).max(Number.MAX_SAFE_INTEGER);
const label = string().trim().required();
const optional = string()
  .trim()
  .nullable()
  .defined()
  .transform((value) => value || null);
const extra = object({
  name: label,
  price_paise: paise.nullable().defined(),
})
  .noUnknown()
  .required();

export const quoteSchema = object({
  amount_paise: paise.required(),
  gst: mixed<Gst>()
    .oneOf(Object.keys(GST_LABELS) as Gst[])
    .nullable()
    .defined(),
  inclusions: optional,
  extras: array().of(extra).required(),
  deposit_paise: paise.nullable().defined(),
  deposit_terms: optional,
  other_terms: optional,
  revision_note: optional,
})
  .noUnknown()
  .default(undefined)
  .optional();

export type Quote = NonNullable<InferType<typeof quoteSchema>>;

export function plainQuote(amount_paise: number): Quote {
  return {
    amount_paise,
    gst: null,
    inclusions: null,
    extras: [],
    deposit_paise: null,
    deposit_terms: null,
    other_terms: null,
    revision_note: null,
  };
}

export type OfferSnapshot = Readonly<{
  version_id: string;
  amount_paise: number;
  gst: Gst | null;
  inclusions: string | null;
  extras: ReadonlyArray<Readonly<Quote["extras"][number]>>;
  deposit_paise: number | null;
  deposit_terms: string | null;
  other_terms: string | null;
}>;

// Allowlist at both levels. A revision note can contain internal instructions.
export function offerSnapshot(version: Quote & { id: string }): OfferSnapshot {
  return Object.freeze({
    version_id: version.id,
    amount_paise: version.amount_paise,
    gst: version.gst,
    inclusions: version.inclusions,
    extras: Object.freeze(
      version.extras.map(({ name, price_paise }) => Object.freeze({ name, price_paise })),
    ),
    deposit_paise: version.deposit_paise,
    deposit_terms: version.deposit_terms,
    other_terms: version.other_terms,
  });
}
