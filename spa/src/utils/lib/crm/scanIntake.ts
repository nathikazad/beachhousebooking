import { GST_LABELS, type Gst, type Quote } from "./quotes";
import { parseRupees } from "./pricing";
import { CHANNELS } from "./contracts";
import { functionDraft } from "./functions";
import { isCalendarDay } from "./functionDate";
import type { IntakeDraft } from "./intake";
import { SERVICES, ANSWERS, functionChoices } from "./functionChoices";
import { readFunctionMonth, readVenues, type Reading, type ScanDraftV2 } from "./scan";

// Apply once on Continue, never on arrival of a model response. After any
// manual edit (including clearing a field), rereads are for comparison only.
function answer(cell?: Reading) {
  return cell && !cell.uncertain ? cell.raw : "";
}

// A single fully legible amount can open a draft for staff to check.
// Neither Continue nor a reread adds a quote. Free text is not an extras list.
export function paperQuote(reading: ScanDraftV2): Quote | undefined {
  if (reading.prices.length !== 1) return;
  const amount_paise = parseRupees(answer(reading.prices[0].amount), "amount_paise");
  if (amount_paise === null) return;
  const q = reading.quote;
  const gst = answer(q.gst).toLowerCase();
  return {
    amount_paise,
    gst: (Object.keys(GST_LABELS) as Gst[]).find((key) => GST_LABELS[key].toLowerCase() === gst) ?? null,
    inclusions: answer(q.inclusions) || null,
    extras: [],
    deposit_paise: parseRupees(answer(q.deposit), "deposit_paise"),
    deposit_terms: answer(q.deposit_terms) || null,
    other_terms: answer(q.other_terms) || null,
    revision_note: null,
  };
}

function choicesFromPaper(f: ScanDraftV2["functions"][number]) {
  const choices = functionChoices();
  choices.venues = readVenues(answer(f.venues)) ?? [];
  for (const { key } of SERVICES) {
    choices[key] = ANSWERS.find((a) => a.value === answer(f[key]))?.value ?? null;
  }
  return choices;
}

export function startScannedIntake(initial: IntakeDraft, reading: ScanDraftV2, primary: number): IntakeDraft {
  const { inquiry, contacts, functions } = reading;
  const referral = answer(inquiry.referral_source).trim();
  const primaryKey = initial.contacts[0].key;
  if (contacts.length && !contacts[primary]) throw Error("Choose a primary contact");
  return {
    ...initial,
    channel: CHANNELS.find((channel) => channel === answer(inquiry.channel)) ?? (referral ? "other" : null),
    received_on: answer(inquiry.received_on),
    bride_name: answer(inquiry.bride_name),
    referral_source: referral || null,
    budget: answer(inquiry.budget),
    notes: answer(inquiry.notes),
    contacts: contacts.length
      ? contacts.map((c, i) => ({
          key: i === primary ? primaryKey : crypto.randomUUID(),
          is_primary: i === primary,
          full_name: answer(c.full_name),
          relationship: answer(c.relationship),
          phone: answer(c.phone),
        }))
      : initial.contacts,
    functions: functions.map((f) => {
      const draft = functionDraft();
      const date = answer(f.event_date);
      const exact = isCalendarDay(date);
      return {
        ...draft,
        name: answer(f.name),
        choices: choicesFromPaper(f),
        event_date: exact ? date : "",
        event_month: exact ? null : readFunctionMonth(date),
        guest_count: answer(f.guest_count),
        start_time: exact ? answer(f.start_time) : "",
        end_time: exact ? answer(f.end_time) : "",
      };
    }),
  };
}
