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

export type OfferSnapshot = Readonly<{
  version_id: string;
  title?: string;
  amount_paise: number;
  gst: Gst | null;
  inclusions: string | null;
  deposit_paise: number | null;
}>;

// Allowlist at both levels. A revision note can contain internal instructions.
export function offerSnapshot(version: Omit<OfferSnapshot, "version_id" | "title"> & { id: string; title?: string | null }): OfferSnapshot {
  return Object.freeze({
    version_id: version.id,
    ...(version.title && { title: version.title }),
    amount_paise: version.amount_paise,
    gst: version.gst,
    inclusions: version.inclusions,
    deposit_paise: version.deposit_paise,
  });
}
