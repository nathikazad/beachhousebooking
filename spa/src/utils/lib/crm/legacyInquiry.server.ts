import { CrmInputError, parseEventForReceipt } from "./contracts";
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

// The previous editor selected its first row by default. Even a valid ID
// cannot authorize throwing away the rest of an uncommitted draft.
const legacyId = string().uuid().lowercase().required();
function singleOffer(value: unknown): Quote | undefined {
  if (
    !record(value) ||
    !Array.isArray(value.options) ||
    value.options.length !== 1 ||
    !record(value.options[0]) ||
    Object.keys(value).some((key) => key !== "options" && key !== "current_option_id")
  )
    return;
  const { name, option_id, ...terms } = value.options[0];
  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.trim() !== name ||
    option_id !== value.current_option_id ||
    !legacyId.isValidSync(option_id, { strict: true }) ||
    "other_terms" in terms
  )
    return;
  // Optional extras and deposit terms are retired; keep the rest of the offer.
  const { extras: _extras, deposit_terms: _terms, ...offer } = terms;
  if (quoteSchema.isValidSync(offer, { strict: true })) return quoteSchema.cast(offer);
}

// Intake drafts live in open tabs. Older clients can retry a whole command
// after losing a response. Compare its original fingerprint *before* deciding
// whether it is safe to accept as a fresh submission.
export function prepareInquiry(raw: Record<string, unknown>) {
  const { contacts, functions, quotes, estimate_paise, ...fields } = raw;
  const people = Array.isArray(contacts) ? contacts.map(splitLegacyContact) : [];
  const rows = Array.isArray(functions) ? functions.map(splitFunction) : [];
  const event = parseEventForReceipt({
    ...fields,
    contacts: people.map((p) => p.contact),
    functions: rows.map((r) => r.fn),
  });
  const legacy = previousQuotes(quotes);
  const selected = singleOffer(legacy?.receipt);
  const estimate = estimate_paise ?? (quotes === undefined ? estimate_paise : legacy?.amount);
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
  return {
    event: !blocked && quote ? { ...event, quote } : event,
    receipt,
    blocked,
    legacyPrice: quote !== undefined && event.quote === undefined,
  };
}
