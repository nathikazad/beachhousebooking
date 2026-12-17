import moment from "moment-timezone";
import { array, boolean, mixed, number, object, string, type InferType } from "yup";
import { CHANNELS, CrmInputError, normalizePhone, parseStay } from "./contracts";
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
    estimate: "Estimate",
    next_promise: "Next step",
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
    service_notes: "Service notes",
    notes: "Schedule notes",
  },
  stays: {
    property: "Property",
    guest_count: "Guests",
    arrival_date: "Arrival",
    arrival_time: "Arrival time",
    departure_date: "Departure",
    departure_time: "Departure time",
    notes: "Stay notes",
  },
  quotes: {
    name: "Option",
    amount: "Price",
    gst: "GST",
    inclusions: "Includes",
    extras: "Extras and prices",
    deposit: "Refundable deposit",
    deposit_terms: "Deposit terms",
    revision: "Revised price",
    notes: "Terms",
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
  functions: array(
    object({ ...shape("functions"), stays: rows("stays") })
      .noUnknown()
      .required()
      .test("function", "Empty function", (v) => !!v.stays?.length || Object.keys(v).length > 1),
  )
    .max(12)
    .required(),
  quotes: rows("quotes"),
  next_steps: rows("next_steps"),
  progress: rows("progress"),
})
  .noUnknown()
  .required();

export type ScanDraftV1 = InferType<typeof form> & { version: 1; photos: ScanSelection };

export const ticks: string[] = SERVICES.map((s) => s.key);
export function readVenues(raw: string) {
  const names = raw.split(",").map((name) => name.trim().toLowerCase());
  const matches = VENUES.filter((venue) => names.includes(venue.toLowerCase()));
  return names.length === matches.length ? matches : null;
}
export const priceFields = ["budget", "estimate", "amount", "revision", "deposit"];
const dateField = (key: string) => key === "received_on" || key === "date" || key.endsWith("_date");

export function validReading(key: string, text: string) {
  try {
    if (key === "phone") normalizePhone(text);
    if (priceFields.includes(key)) parseRupees(text, "estimate_paise");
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
    priceFields.includes(key) ||
    ticks.includes(key) ||
    key === "gst" ||
    key === "extras" ||
    key === "venues"
  );
}

// Each cell can be legible while the pair contradicts the stay rules.
// Neither endpoint is more trustworthy. Keep both available for comparison.
function checkStayOrder(stay: ScanDraftV1["functions"][number]["stays"][number]) {
  const { arrival_date, departure_date, arrival_time, departure_time } = stay;
  if (!arrival_date || arrival_date.uncertain || !departure_date || departure_date.uncertain) return;
  try {
    parseStay({
      arrival_date: arrival_date.raw,
      departure_date: departure_date.raw,
      arrival_time: arrival_time?.uncertain ? null : arrival_time?.raw,
      departure_time: departure_time?.uncertain ? null : departure_time?.raw,
    });
  } catch (error) {
    if (!(error instanceof CrmInputError)) throw error;
    if (error.path === "departure_date") {
      arrival_date.uncertain = departure_date.uncertain = true;
    } else if (error.path === "departure_time" && arrival_time && departure_time) {
      arrival_time.uncertain = departure_time.uncertain = true;
    } else throw error;
  }
}

export function parseReading(input: unknown, photos: ScanSelection): ScanDraftV1 {
  // Older readers can still send a corner reference. Discard only that key
  // before strict validation so it never becomes a required paper check.
  if (input && typeof input === "object" && !Array.isArray(input) && "inquiry" in input) {
    const { inquiry } = input;
    if (inquiry && typeof inquiry === "object" && !Array.isArray(inquiry) && "form_number" in inquiry) {
      const { form_number: _ignored, ...current } = inquiry;
      input = { ...input, inquiry: current };
    }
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
  value.quotes = value.quotes.filter(normalize);
  value.next_steps = value.next_steps.filter(normalize);
  value.progress = value.progress.filter(normalize);
  value.functions = value.functions.flatMap(({ stays, ...fn }) => {
    const kept = stays.filter(normalize);
    kept.forEach(checkStayOrder);
    normalize(fn);
    // Validate legacy v1 schedule notes, but never import a value staff can't review.
    delete fn.notes;
    return Object.keys(fn).length || kept.length ? [{ ...fn, stays: kept }] : [];
  });
  if (
    !Object.keys(value.inquiry).length &&
    !value.contacts.length &&
    !value.functions.length &&
    !value.quotes.length &&
    !value.next_steps.length &&
    !value.progress.length
  ) throw Error("Unreadable form");
  return { ...value, version: 1, photos };
}

export function parseScanResponse(input: unknown, selected: ScanSelection) {
  if (!input || typeof input !== "object") throw Error();
  const { version, photos, ...reading } = input as Record<string, unknown>;
  if (version !== 1 || !sameSelection(selected, parseSelection(photos))) throw Error();
  return parseReading(reading, selected);
}
