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
const id = string().uuid().lowercase().required();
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

const option = object({
  option_id: id,
  name: label,
  amount_paise: paise.required(),
  gst: mixed<Gst>()
    .oneOf(Object.keys(GST_LABELS) as Gst[])
    .nullable()
    .defined(),
  inclusions: optional,
  extras: array().of(extra).required(),
  deposit_paise: paise.nullable().defined(),
  deposit_terms: optional,
  revision_note: optional,
})
  .noUnknown()
  .required();

// The parent validates strictly before casting. No options means the original
// estimate-only flow, so keep the key absent on older submission retries.
export const quotesSchema = object({
  current_option_id: id,
  options: array().of(option).min(1).required(),
})
  .noUnknown()
  .default(undefined)
  .optional()
  .test("selection", "Invalid selection", (quotes) => {
    if (!quotes) return true;
    if (!Array.isArray(quotes.options)) return false;
    const ids = new Set(quotes.options.map((item) => item?.option_id));
    return ids.size === quotes.options.length && ids.has(quotes.current_option_id);
  });

export type QuoteBook = NonNullable<InferType<typeof quotesSchema>>;
export type QuoteOption = QuoteBook["options"][number];

// An editor seed has no price until one can be read or supplied by staff.
// Only a validated QuoteOption can enter the book.
export type QuoteSeed = Omit<QuoteOption, "amount_paise"> & { amount_paise: number | null };

export function currentOption(book: QuoteBook) {
  return book.options.find((item) => item.option_id === book.current_option_id)!;
}

export function putOption(book: QuoteBook | undefined, option: QuoteOption): QuoteBook {
  if (!book) return { current_option_id: option.option_id, options: [option] };
  const matches = (item: QuoteOption) => item.option_id === option.option_id;
  const options = book.options.some(matches)
    ? book.options.map((item) => (matches(item) ? option : item))
    : [...book.options, option];
  return { ...book, options };
}

export function plainOption(
  amount_paise: number,
  name: string,
  option_id: string = crypto.randomUUID(),
): QuoteOption {
  return {
    option_id,
    name,
    amount_paise,
    gst: null,
    inclusions: null,
    extras: [],
    deposit_paise: null,
    deposit_terms: null,
    revision_note: null,
  };
}

export type OfferSnapshot = Readonly<{
  version_id: string | null;
  option_id: string | null;
  name: string | null;
  amount_paise: number;
  gst: Gst | null;
  inclusions: string | null;
  extras: ReadonlyArray<Readonly<QuoteOption["extras"][number]>>;
  deposit_paise: number | null;
  deposit_terms: string | null;
}>;

// Allowlist at both levels. A revision note can contain internal instructions.
export function offerSnapshot(
  estimate: number | null,
  version?: QuoteOption & { id: string },
): OfferSnapshot | null {
  if (!version && estimate === null) return null;
  return Object.freeze({
    version_id: version?.id ?? null,
    option_id: version?.option_id ?? null,
    name: version?.name ?? null,
    amount_paise: version?.amount_paise ?? estimate!,
    gst: version?.gst ?? null,
    inclusions: version?.inclusions ?? null,
    extras: Object.freeze(
      (version?.extras ?? []).map(({ name, price_paise }) => Object.freeze({ name, price_paise })),
    ),
    deposit_paise: version?.deposit_paise ?? null,
    deposit_terms: version?.deposit_terms ?? null,
  });
}
