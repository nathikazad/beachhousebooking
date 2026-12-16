import type { QueryExecutor } from "../helper";
import { CrmInputError, parseEvent, type CreateEvent, type SaveResult } from "./contracts";
import { asStaff } from "./events.server";
import {
  canUpdate,
  matchContacts,
  parseMatch,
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
  const event = parseEvent(raw);
  return asStaff(token, (db) => saveMatchedInquiry(db, event, match));
}

// Call inside asStaff with the parsed, still-unresolved BH-31 event.
// An identical retry must succeed even after its own save changed the matches.
export async function saveMatchedInquiry(
  db: QueryExecutor,
  event: CreateEvent,
  input?: unknown,
): Promise<SaveResult> {
  const contacts = matchContacts(event.contacts);
  const match = parseMatch(input);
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
    [...request, JSON.stringify({ event, match })],
  );
  if (submission.saved) {
    if (!submission.hash.equals(submission.previous)) throw new ChangedInquiry(submission.saved);
    return { event_id: submission.saved, replayed: true };
  }
  // A submission created before matching shipped can only replay its original create.
  if (submission.created) {
    if (match) throw new ChangedInquiry(submission.created);
    return (await db.query("select crm_private.create_event($1) as saved", [JSON.stringify(event)])).rows[0]
      .saved;
  }

  // Lock even absent numbers. Under READ COMMITTED the next statement sees
  // any links inserted by a competing save while we were waiting.
  await db.query(
    `select pg_advisory_xact_lock(lock_id) from (
    select distinct hashtextextended(phone, 6) as lock_id from unnest($1::text[]) as phone order by lock_id
  ) locks`,
    [contacts.map((c) => c.phone)],
  );
  const current = await candidates(db, contacts);
  if (match ? match.snapshot !== current.snapshot : current.people.length) stale();

  const choices = match?.people ?? [];
  if (
    match &&
    (choices.length !== contacts.length || !contacts.every((c) => choices.some((p) => p.key === c.key)))
  ) {
    throw new CrmInputError("match.people");
  }
  const people = resolvePeople(contacts, current, choices);
  if (!people) throw new CrmInputError("match.people");
  const payload = {
    ...event,
    contacts: event.contacts.map((contact, i) => {
      const choice = people[i];
      if (choice.kind === "new") return contact;
      const { key, is_primary, relationship, responsibilities } = contact;
      return { key, is_primary, relationship, responsibilities, existing_person_id: choice.personId };
    }),
  };

  const target = match?.event;
  let saved: SaveResult;
  if (target?.kind === "update") {
    const candidate = current.events.find((e) => e.id === target.eventId);
    if (!candidate || !canUpdate(candidate) || candidate.revision !== target.revision) stale();
    saved = (
      await db.query("select crm_private.add_inquiry($1,$2,$3) as result", [
        target.eventId,
        target.revision,
        // Only record the incoming inquiry details intended for history.
        JSON.stringify({
          received_on: event.received_on,
          channel: event.channel,
          referral_source: event.referral_source,
          form_number: event.form_number,
          bride_name: event.bride_name,
          notes: event.notes,
          contacts: payload.contacts,
          functions: event.functions,
          follow_ups: event.follow_ups,
        }),
      ])
    ).rows[0].result;
  } else {
    saved = (await db.query("select crm_private.create_event($1) as result", [JSON.stringify(payload)]))
      .rows[0].result;
  }
  // Additional intake writes belong here, inside the transaction and after replay recovery.
  await db.query(
    `insert into crm_private.inquiry_submissions(actor_id,request_id,fingerprint,event_id)
    values($1,$2,$3,$4)`,
    [...request, submission.hash, saved.event_id],
  );
  return saved;
}
