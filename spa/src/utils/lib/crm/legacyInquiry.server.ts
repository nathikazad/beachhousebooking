import { CrmInputError, parseEventForReceipt } from "./contracts";
import { splitLegacyContact } from "./legacyContact.server";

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

// Preserve the original receipt format independently of the current editor.
// Blank optional fields were cast to null on every row, selected or otherwise.
function previousQuotes(value: unknown) {
  if (!record(value) || !Array.isArray(value.options)) return;
  const options = value.options.map((item: unknown) => {
    if (!record(item)) return item;
    const row = { ...item };
    for (const key of ["inclusions", "deposit_terms", "revision_note"]) {
      if (row[key] === "") row[key] = null;
    }
    return row;
  });
  const current = options.find((row) => record(row) && row.option_id === value.current_option_id);
  return {
    receipt: { ...value, options },
    amount: record(current) ? current.amount_paise : undefined,
  };
}

// Prior forms omitted retired fields and cast blank text to null before
// recording the submission fingerprint. Never import this into the event.
function previousQuote(value: unknown) {
  if (!record(value)) return value;
  const { extras: _extras, deposit_terms: _deposit, other_terms: _terms, ...quote } = value;
  for (const key of ["inclusions", "revision_note"]) if (quote[key] === "") quote[key] = null;
  return quote;
}

// Intake drafts live in open tabs. Older clients can retry a whole command
// after losing a response. Compare its original fingerprint *before* deciding
// whether it is safe to accept as a fresh submission.
export function prepareInquiry(raw: Record<string, unknown>) {
  const { contacts, functions, quote, quotes, estimate_paise, ...fields } = raw;
  const people = Array.isArray(contacts) ? contacts.map(splitLegacyContact) : [];
  const rows = Array.isArray(functions) ? functions.map(splitFunction) : [];
  const event = parseEventForReceipt({
    ...fields,
    contacts: people.map((p) => p.contact),
    functions: rows.map((r) => r.fn),
  });
  const legacy = previousQuotes(quotes);
  const estimate = estimate_paise ?? (quotes === undefined ? estimate_paise : legacy?.amount);
  const receipt = {
    ...event,
    contacts: event.contacts.map((c, i) => ({ ...c, responsibilities: people[i].retired })),
    functions: event.functions.map((f, i) => ({ ...f, stays: rows[i].retired })),
    quote: previousQuote(quote),
    quotes: legacy?.receipt ?? quotes,
    estimate_paise: estimate,
  };
  const blocked = rows.some((row) => row.retired?.length)
    ? "functions"
    : quote !== undefined || quotes !== undefined || estimate_paise !== undefined
      ? "quote"
      : undefined;
  return { event, receipt, blocked };
}
