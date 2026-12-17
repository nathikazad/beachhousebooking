import { CrmInputError, parseEvent } from "./contracts";
import { splitLegacyContact } from "./legacyContact.server";
import { plainQuote, quoteSchema, type Quote } from "./quotes";
import { string } from "yup";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// The old parser normalized textual answers and minute precision before
// hashing them. Keep that shape solely for comparing already issued receipts.
function splitFunction(value: unknown) {
  if (!record(value) || !("stays" in value)) return { fn: value, retired: undefined };
  const { stays, ...fn } = value;
  if (!Array.isArray(stays)) throw new CrmInputError("functions");
  const retired = stays.map((row) => {
    if (!record(row)) throw new CrmInputError("functions");
    return Object.fromEntries(
      Object.entries(row).map(([key, field]) => {
        if (typeof field !== "string") return [key, field];
        const text = field.trim();
        return [key, key.endsWith("_time") ? text.replace(/^(\d\d:\d\d):00$/, "$1") || null : text || null];
      }),
    );
  });
  return { fn, retired };
}

const legacyId = string().uuid().lowercase().required();
function decodeQuotes(value: unknown) {
  if (
    !record(value) ||
    !Array.isArray(value.options) ||
    Object.keys(value).some((k) => k !== "options" && k !== "current_option_id")
  )
    return;
  const ids = new Set<string>();
  const options = [];
  let selected: Quote | undefined;
  for (const row of value.options) {
    if (!record(row)) return;
    const { name, option_id, ...terms } = row;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      !legacyId.isValidSync(option_id, { strict: true }) ||
      ids.has(option_id) ||
      "other_terms" in terms
    )
      return;
    ids.add(option_id);
    const offer = { ...terms, other_terms: null };
    if (!quoteSchema.isValidSync(offer, { strict: true })) return;
    // The previous schema normalized blank optional text to null even on
    // unselected offers. A committed receipt covers the entire original book.
    const normalized = quoteSchema.cast(offer)!;
    const { other_terms: _added, ...previous } = normalized;
    options.push({ ...previous, option_id, name });
    if (option_id === value.current_option_id) selected = normalized;
  }
  if (selected) return { selected, receipt: { current_option_id: value.current_option_id, options } };
}

// Intake drafts live in open tabs. Older clients can retry a whole command
// after losing a response. Compare its original fingerprint *before* deciding
// whether it is safe to accept as a fresh submission.
export function prepareInquiry(raw: Record<string, unknown>) {
  const { contacts, functions, quotes, estimate_paise, ...fields } = raw;
  const people = Array.isArray(contacts) ? contacts.map(splitLegacyContact) : [];
  const rows = Array.isArray(functions) ? functions.map(splitFunction) : [];
  const event = parseEvent({
    ...fields,
    contacts: people.map((p) => p.contact),
    functions: rows.map((r) => r.fn),
  });
  const legacy = decodeQuotes(quotes);
  const selected = legacy?.selected;
  const estimate = estimate_paise ?? (quotes === undefined ? estimate_paise : selected?.amount_paise);
  const receipt = {
    ...event,
    contacts: event.contacts.map((c, i) => ({ ...c, responsibilities: people[i].retired })),
    functions: event.functions.map((f, i) => ({ ...f, stays: rows[i].retired })),
    quotes: legacy?.receipt ?? quotes,
    estimate_paise: estimate,
  };
  // Never silently discard accommodation data on an uncommitted older form.
  // A competing offer, missing selection or conflicting price also needs review.
  const blocked = rows.some((row) => row.retired?.length)
    ? "functions"
    : (event.quote && (quotes !== undefined || estimate_paise !== undefined)) ||
        (quotes !== undefined && (!selected || selected.amount_paise !== estimate)) ||
        (estimate != null &&
          (typeof estimate !== "number" || !Number.isSafeInteger(estimate) || estimate < 0))
      ? "quote"
      : undefined;
  const quote = selected ?? (typeof estimate === "number" ? plainQuote(estimate) : undefined);
  return { event: !blocked && quote ? { ...event, quote } : event, receipt, blocked };
}
