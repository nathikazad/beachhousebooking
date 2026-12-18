import moment from "moment-timezone";
import { array, boolean, mixed, number, object, string, type InferType } from "yup";
import { CHANNELS, CrmInputError, normalizePhone } from "./contracts";
import { SERVICES, ANSWERS, VENUES } from "./functionChoices";
import { parseRupees } from "./pricing";
import { sides, type PhotoSelection } from "./photos";

const version = number().integer().positive().max(2147483647).required();
const selection = object({ draft_id: string().uuid().required(), front: version, back: version })
  .noUnknown()
  .required();
export type ScanSelection = InferType<typeof selection>;

export function parseSelection(input: unknown): ScanSelection {
  if (!selection.isValidSync(input, { strict: true })) throw new CrmInputError("photos.draft");
  return input;
}

export function sameSelection(a: PhotoSelection, b?: PhotoSelection) {
  return a.draft_id === b?.draft_id && a.front === b.front && a.back === b.back;
}

// One vocabulary for the vision prompt, accepted keys and staff review.
// An absent field is unknown. Never infer No from an empty box.
export const fields = {
  inquiry: {
    received_on: "Inquiry date",
    channel: "Channel",
    referral_source: "Source",
    bride_name: "Bride",
    budget: "Budget",
    notes: "Handwritten notes",
  },
  contacts: {
    full_name: "Name",
    phone: "Mobile",
    relationship: "Relationship",
  },
  functions: {
    name: "Function",
    event_date: "Date",
    start_time: "Start",
    end_time: "End",
    guest_count: "Guests",
    venues: "Locations",
    dj: "DJ",
    kitchen: "Kitchen",
    valet: "Valet",
    beach_setup: "Beach setup",
    stay_requested: "Overnight stay",
    notes: "Schedule notes",
  },
  // Distinct marks are comparison evidence, never a list of offers.
  prices: { amount: "Quoted amount" },
  quote: {
    gst: "GST",
    inclusions: "Includes",
    deposit: "Refundable deposit",
  },
  next_steps: {
    action: "Action",
    recipient: "Contact",
    assignee: "Rep",
    due_date: "Date",
    due_time: "Time",
    note: "Note",
  },
  progress: { date: "Date", author: "Written by", notes: "Update" },
} as const;

const cell = object({
  raw: string()
    .defined()
    .max(2000)
    .matches(/^[^\u0000]*$/),
  side: mixed<(typeof sides)[number]>().oneOf(sides).required(),
  uncertain: boolean().required(),
})
  .noUnknown()
  .default(undefined)
  .optional();
export type Reading = NonNullable<InferType<typeof cell>>;

function shape<T extends keyof typeof fields>(group: T) {
  return Object.fromEntries(Object.keys(fields[group]).map((key) => [key, cell])) as Record<
    keyof (typeof fields)[T],
    typeof cell
  >;
}

function rows<T extends keyof typeof fields>(group: T) {
  return array(
    object(shape(group))
      .noUnknown()
      .required()
      .test("row", "Empty row", (v) => !!Object.keys(v).length),
  )
    .max(24)
    .required();
}

const page = mixed<"read" | "unreadable">().oneOf(["read", "unreadable"]).required();
const form = object({
  pages: object({ front: page, back: page }).noUnknown().required(),
  inquiry: object(shape("inquiry")).noUnknown().required(),
  contacts: rows("contacts"),
  functions: rows("functions").max(12),
  prices: rows("prices"),
  quote: object(shape("quote")).noUnknown().required(),
  next_steps: rows("next_steps"),
  progress: rows("progress"),
})
  .noUnknown()
  .required();

export type ScanDraftV2 = InferType<typeof form> & { version: 2; photos: ScanSelection };

export const ticks: string[] = SERVICES.map((s) => s.key);
export function readVenues(raw: string) {
  const names = raw.split(",").map((name) => name.trim().toLowerCase());
  const matches = VENUES.filter((venue) => names.includes(venue.toLowerCase()));
  return names.length === matches.length ? matches : null;
}
export const priceFields = ["budget", "amount", "deposit"] as const;
function isPrice(key: string): key is (typeof priceFields)[number] {
  return priceFields.some((field) => field === key);
}
const dateField = (key: string) => key === "received_on" || key === "date" || key.endsWith("_date");

export function validReading(key: string, text: string) {
  try {
    if (key === "phone") normalizePhone(text);
    if (isPrice(key)) parseRupees(text, `${key}_paise`);
    if (dateField(key)) return !text.startsWith("0000") && moment.utc(text, "YYYY-MM-DD", true).isValid();
    if (key.endsWith("_time")) return /^([01]\d|2[0-3]):[0-5]\d$/.test(text);
    if (key === "guest_count") return /^\d+$/.test(text) && Number(text) <= 2147483647;
    if (key === "channel") return CHANNELS.some((c) => c === text);
    if (key === "venues") return !!readVenues(text);
    if (ticks.includes(key)) return ANSWERS.some((a) => a.value === text);
    return true;
  } catch {
    return false;
  }
}

export function needsCheck(key: string, value: Reading) {
  return (
    value.uncertain ||
    key === "phone" ||
    dateField(key) ||
    isPrice(key) ||
    ticks.includes(key) ||
    key === "gst" ||
    key === "venues"
  );
}

export function parseReading(input: unknown, photos: ScanSelection): ScanDraftV2 {
  // Older readers can still send a corner reference, a next step, service
  // notes or retired quote terms. Discard only those keys before strict
  // validation so they never become required paper checks.
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const reading = { ...(input as Record<string, unknown>) };
    const { inquiry, functions, quote } = reading;
    if (quote && typeof quote === "object" && !Array.isArray(quote)) {
      const { extras: _extras, deposit_terms: _deposit, other_terms: _other, ...current } = quote as Record<
        string,
        unknown
      >;
      reading.quote = current;
    }
    if (inquiry && typeof inquiry === "object" && !Array.isArray(inquiry)) {
      const { form_number: _form, next_promise: _promise, ...current } = inquiry as Record<string, unknown>;
      reading.inquiry = current;
    }
    if (Array.isArray(functions)) {
      reading.functions = functions.map((fn) => {
        if (!fn || typeof fn !== "object" || Array.isArray(fn)) return fn;
        const { service_notes: _notes, ...current } = fn as Record<string, unknown>;
        return current;
      });
    }
    input = reading;
  }
  if (!form.isValidSync(input, { strict: true })) throw Error("Invalid reading");
  const value = structuredClone(input);
  let count = 0;
  function normalize(group: Record<string, Reading | undefined>) {
    for (const [key, field] of Object.entries(group)) {
      if (!field || value.pages[field.side] !== "read" || ++count > 300) throw Error("Invalid reading");
      field.raw = field.raw.trim();
      if (!field.raw) {
        delete group[key];
        continue;
      }
      if (!validReading(key, field.raw)) field.uncertain = true;
    }
    return Object.keys(group).length > 0;
  }
  normalize(value.inquiry);
  value.contacts = value.contacts.filter(normalize);
  normalize(value.quote);
  value.prices = value.prices.filter(normalize);
  if (value.prices.length > 1) {
    // Even equal amounts can describe different terms. Keep every mark
    // and its original page for staff, without choosing a current price.
    for (const { amount } of value.prices) if (amount) amount.uncertain = true;
    for (const cell of Object.values(value.quote)) if (cell) cell.uncertain = true;
  }
  value.next_steps = value.next_steps.filter(normalize);
  value.progress = value.progress.filter(normalize);
  value.functions = value.functions.filter((fn) => {
    normalize(fn);
    // Validate legacy v1 schedule notes, but never import a value staff can't review.
    delete fn.notes;
    return Object.keys(fn).length > 0;
  });
  if (
    !Object.keys(value.inquiry).length &&
    !value.contacts.length &&
    !value.functions.length &&
    !value.prices.length &&
    !Object.keys(value.quote).length &&
    !value.next_steps.length &&
    !value.progress.length
  )
    throw Error("Unreadable form");
  return { ...value, version: 2, photos };
}

export function parseScanResponse(input: unknown, selected: ScanSelection) {
  if (!input || typeof input !== "object") throw Error();
  const { version, photos, ...reading } = input as Record<string, unknown>;
  if (version !== 2 || !sameSelection(selected, parseSelection(photos))) throw Error();
  return parseReading(reading, selected);
}
