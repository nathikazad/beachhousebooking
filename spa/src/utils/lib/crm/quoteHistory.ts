import type { CrmRows } from "./database.types";
import type { Gst } from "./quotes";

export type QuoteVersion = CrmRows["crm_quote_versions"] & {
  gst: Gst | null;
  actor: { display_name: string } | null;
};

type QuoteBook = { quotes: QuoteVersion[]; previous_quotes: QuoteVersion[] };

// Corrections keep the original row's position. Only the explicit legacy
// pointer identifies an old offer. Other old prices remain in history.
export function eventQuotes(
  versions: QuoteVersion[],
  legacyId: string | null,
  legacyAmount: number | null,
): QuoteBook {
  const legacy = legacyId && versions.find((v) => v.id === legacyId);
  if ((legacyId && (!legacy || legacy.amount_paise !== legacyAmount)) || (!legacyId && legacyAmount != null))
    throw Error("Incomplete quote. Reload the event.");
  const next = successors(versions);
  const roots = versions.filter((v) => !v.previous_version_id && (v.title || v.id === legacyId));
  // Reads are newest first, including across pages.
  const quotes = roots.reverse().map((root) => lastVersion(root, next));
  const visible = new Set(quotes.map((v) => v.id));
  return { quotes, previous_quotes: versions.filter((v) => !visible.has(v.id)) };
}

function successors(versions: QuoteVersion[]) {
  const next = new Map<string, QuoteVersion>();
  for (const v of versions) if (v.previous_version_id) next.set(v.previous_version_id, v);
  return next;
}

function lastVersion(version: QuoteVersion, next: Map<string, QuoteVersion>) {
  let remaining = next.size;
  while (next.has(version.id)) {
    if (!remaining--) throw Error("Invalid quote history.");
    version = next.get(version.id)!;
  }
  return version;
}

export function latestQuote(event: QuoteBook, versionId: string) {
  const versions = [...event.quotes, ...event.previous_quotes];
  const start = versions.find((v) => v.id === versionId);
  if (!start) return;
  const latest = lastVersion(start, successors(versions));
  return event.quotes.includes(latest) ? latest : undefined;
}
