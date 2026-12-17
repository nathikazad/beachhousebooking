import { GST_LABELS, type Gst, type QuoteSeed } from "./quotes";
import { parseRupees } from "./pricing";
import { CHANNELS } from "./contracts";
import { functionDraft } from "./functions";
import type { IntakeDraft } from "./intake";
import { SERVICES, ANSWERS, functionChoices } from "./functionChoices";
import { readVenues, type Reading, type ScanDraftV1 } from "./scan";

// Apply once on Continue, never on arrival of a model response. After any
// manual edit (including clearing a field), rereads are for comparison only.
function answer(cell?: Reading) {
  return cell && !cell.uncertain ? cell.raw : "";
}

// A paper option is only a suggestion. Never infer a current price from
// multiple revisions, split free text into charges or invent a revision.
export function paperQuotes(reading: ScanDraftV1): QuoteSeed[] {
  return reading.quotes.map((q) => {
    const gst = answer(q.gst).toLowerCase();
    return {
      option_id: crypto.randomUUID(),
      name: answer(q.name),
      amount_paise: q.revision ? null : parseRupees(answer(q.amount), "estimate_paise"),
      gst: (Object.keys(GST_LABELS) as Gst[]).find((key) => GST_LABELS[key].toLowerCase() === gst) ?? null,
      inclusions: answer(q.inclusions) || null,
      extras: [],
      deposit_paise: parseRupees(answer(q.deposit), "estimate_paise"),
      deposit_terms: answer(q.deposit_terms) || null,
      revision_note: null,
    };
  });
}

function choicesFromPaper(f: ScanDraftV1["functions"][number]) {
  const choices = functionChoices();
  choices.venues = readVenues(answer(f.venues)) ?? [];
  choices.service_notes = answer(f.service_notes) || null;
  for (const { key } of SERVICES) {
    choices[key] = ANSWERS.find((a) => a.value === answer(f[key]))?.value ?? null;
  }
  return choices;
}

type PaperStay = ScanDraftV1["functions"][number]["stays"][number];

// A wholly unclear row still needs review but has no editable stay. Key the
// other rows by their original position, before filtering or staff edits.
export function scannedStayKey(functionKey: string, row: PaperStay, index: number) {
  return Object.values(row).some(answer) ? `${functionKey}:paper:${index}` : null;
}

function staysFromPaper(functionKey: string, rows: PaperStay[]) {
  const stays = rows.flatMap((row, index) => {
    const key = scannedStayKey(functionKey, row, index);
    if (!key) return [];
    return {
      key,
      property: answer(row.property),
      guest_count: answer(row.guest_count),
      arrival_date: answer(row.arrival_date),
      arrival_time: answer(row.arrival_time),
      departure_date: answer(row.departure_date),
      departure_time: answer(row.departure_time),
      notes: answer(row.notes),
    };
  });
  return stays.length ? stays : undefined;
}

export function startScannedIntake(initial: IntakeDraft, reading: ScanDraftV1, primary: number): IntakeDraft {
  const { inquiry, contacts, functions } = reading;
  const referral = answer(inquiry.referral_source).trim();
  const primaryKey = initial.contacts[0].key;
  if (contacts.length && !contacts[primary]) throw Error("Choose a primary contact");
  return {
    ...initial,
    channel: CHANNELS.find((channel) => channel === answer(inquiry.channel)) ?? (referral ? "other" : null),
    received_on: answer(inquiry.received_on),
    form_number: answer(inquiry.form_number),
    bride_name: answer(inquiry.bride_name),
    referral_source: referral || null,
    budget: answer(inquiry.budget),
    estimate: answer(inquiry.estimate),
    next_promise: answer(inquiry.next_promise),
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
      return {
        ...draft,
        name: answer(f.name),
        choices: choicesFromPaper(f),
        stays: staysFromPaper(draft.key, f.stays),
        event_date: answer(f.event_date),
        guest_count: answer(f.guest_count),
        start_time: answer(f.start_time),
        end_time: answer(f.end_time),
        notes: answer(f.notes),
      };
    }),
    // Paper promises and historical updates are not assigned work.
    follow_ups: initial.follow_ups.map((f) => ({
      ...f,
      due_date: "",
      due_time: "",
    })),
  };
}
