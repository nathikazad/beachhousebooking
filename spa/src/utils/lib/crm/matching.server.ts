import { prepareInquiry } from "./legacyInquiry.server";
import { applyInquiryPricing } from "./pricing.server";
import type { QueryExecutor } from "../helper";
import { CrmInputError, requireDatedFunctions, type CreateEvent, type SaveResult } from "./contracts";
import { attachPhotos } from "./photos.server";
import { asStaff, insertFunctionChoices, saveIntakeProgress } from "./events.server";
import {
  canUpdate,
  matchContacts,
  parseMatch,
  protectedQuote,
  resolvePeople,
  type MatchContact,
  type Matches,
} from "./matching";

async function candidates(db: QueryExecutor, contacts: MatchContact[]): Promise<Matches> {
  const { rows } = await db.query("select crm_private.inquiry_matches($1) as matches", [
    JSON.stringify(contacts),
  ]);
  return rows[0].matches;
}

export function checkInquiry(token: string, input: unknown) {
  const contacts = matchContacts(input);
  return asStaff(token, (db) => candidates(db, contacts));
}

// Return the caller's own committed event for changed retries on either
// branch. BH-31's create-only recovery cannot find an append by request ID.
export class ChangedInquiry extends Error {
  readonly code = "CR002";
  constructor(readonly eventId: string) {
    super("Submission changed");
  }
}

function stale(): never {
  throw Object.assign(new Error("Review inquiry again"), { code: "CR003" });
}

export function saveInquiry(token: string, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new CrmInputError("input");
  const { match, ...raw } = input as Record<string, unknown>;
  const prepared = prepareInquiry(raw);
  return asStaff(token, (db) => saveMatchedInquiry(db, prepared.event, match, prepared));
}

// Call inside asStaff with the parsed, still-unresolved BH-31 event.
// An identical retry must succeed even after its own save changed the matches.
export async function saveMatchedInquiry(
  db: QueryExecutor,
  event: CreateEvent,
  input?: unknown,
  prepared?: Pick<ReturnType<typeof prepareInquiry>, "receipt" | "blocked" | "legacyPrice">,
): Promise<SaveResult> {
  const match = parseMatch(input);
  const receiptEvent = prepared?.receipt ?? event;
  const {
    rows: [actor],
  } = await db.query("select crm_private.require_active(public.crm_current_staff_id()) as id");
  const request = [actor.id, event.request_id.toLowerCase()];
  await db.query("select pg_advisory_xact_lock(hashtextextended($1, 5))", [request.join(":")]);
  const {
    rows: [submission],
  } = await db.query(
    `
    select sha256(convert_to($3::jsonb::text,'UTF8')) as hash,
      (select fingerprint from crm_private.inquiry_submissions where actor_id=$1 and request_id=$2) as previous,
      (select event_id from crm_private.inquiry_submissions where actor_id=$1 and request_id=$2) as saved,
      (select id from public.crm_events where created_by=$1 and request_id=$2) as created`,
    [...request, JSON.stringify({ event: receiptEvent, match })],
  );
  if (submission.saved) {
    if (!submission.hash.equals(submission.previous)) throw new ChangedInquiry(submission.saved);
    return { event_id: submission.saved, replayed: true };
  }
  // A submission created before matching shipped can only replay its original create.
  if (submission.created) {
    if (match) throw new ChangedInquiry(submission.created);
    return (await db.query("select crm_private.create_event($1) as saved", [JSON.stringify(receiptEvent)]))
      .rows[0].saved;
  }

  requireDatedFunctions(event);
  if (prepared?.blocked) throw new CrmInputError(prepared.blocked);
  if (event.follow_ups?.length) throw new CrmInputError("follow_ups");

  // The ID-only shape is valid for a legacy replay, never for a fresh intake.
  const contacts = matchContacts(event.contacts);
  const target = match?.event;
  const choices = match?.people ?? [];
  // Lock even absent numbers. Under READ COMMITTED the next statement sees
  // any links inserted by a competing save while we were waiting.
  await db.query(
    // Same lexical order as edit_event_section, including numbers with no person yet.
    `select pg_advisory_xact_lock(hashtextextended(phone, 6)) from (
       select distinct phone collate "C" as phone from unnest($1::text[]) as phones(phone) order by 1
     ) locks`,
    [contacts.map((c) => c.phone)],
  );
  // Contact edits lock the event before the person. Wait for both before
  // reading the snapshot, even on a separate celebration reusing a person.
  // A foreign key alone would allow concurrent name and phone changes.
  if (target?.kind === "update") {
    const locked = await db.query(
      "select id from public.crm_events where id=$1 and revision=$2 for no key update",
      [target.eventId, target.revision],
    );
    if (!locked.rows.length) stale();
  }
  const personIds = choices.flatMap((p) => (p.kind === "existing" ? [p.personId] : []));
  if (personIds.length) {
    await db.query("select id from public.crm_people where id=any($1::uuid[]) order by id for share", [
      personIds,
    ]);
  }
  const current = await candidates(db, contacts);
  if (match ? match.snapshot !== current.snapshot : current.people.length) stale();

  const people = resolvePeople(contacts, current, choices, match ? "submitted" : "review");
  if (!people) throw new CrmInputError("match.people");
  // Fingerprint the entire submission above, but never include a private
  // update, quote details or photo references in event fields or the matched inquiry history snapshot.
  const { progress_note, photos, quote, ...fields } = event;
  const payload = {
    ...fields,
    contacts: event.contacts.map((contact, i) => {
      const choice = people[i];
      if (choice.kind === "new") return contact;
      const { key, is_primary, relationship } = contact;
      return { key, is_primary, relationship, existing_person_id: choice.personId };
    }),
  };

  let saved: SaveResult;
  if (target?.kind === "update") {
    const candidate = current.events.find((e) => e.id === target.eventId);
    if (!candidate || !canUpdate(candidate) || candidate.revision !== target.revision) stale();
    const protection = protectedQuote(candidate, quote);
    // An older editor cannot present the required consent. Repeating
    // matching would trap the draft in a stale-review loop.
    if (prepared?.legacyPrice && protection && !target.keep_quote) throw new CrmInputError("quote");
    if (!!target.keep_quote !== !!protection) stale();
    saved = (
      await db.query("select crm_private.add_inquiry($1,$2,$3) as result", [
        target.eventId,
        target.revision,
        JSON.stringify(payload),
      ])
    ).rows[0].result;
  } else {
    saved = (
      await db.query("select crm_private.create_event($1) as result", [
        JSON.stringify({ ...payload, quote }),
      ])
    ).rows[0].result;
  }
  // The parent owns the revision and history. Fill blanks before recording the receipt.
  await insertFunctionChoices(db, saved, event.functions);
  await applyInquiryPricing(db, target?.kind === "update" && target.keep_quote ? fields : event, saved);
  await saveIntakeProgress(db, saved, progress_note);
  await attachPhotos(db, photos, saved);
  await db.query(
    `insert into crm_private.inquiry_submissions(actor_id,request_id,fingerprint,event_id)
    values($1,$2,$3,$4)`,
    [...request, submission.hash, saved.event_id],
  );
  return saved;
}
