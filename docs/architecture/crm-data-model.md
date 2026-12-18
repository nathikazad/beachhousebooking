# Blue House CRM data model

One inquiry is one event, even for a three-day wedding. An Auth user, a staff
member, a person and a person's role in a wedding have different identities.
CRM uses Booking’s guarded operations for holds. Booking owns payments. See the
[local database guide](../../supabase/README.md#crm-development) for commands.

## Relationships

Names below omit the public `crm_` prefix. Only the first seven tables in
the dictionary ship in BH-31. Dotted associations describe future features.

```mermaid
erDiagram
  AUTH_USERS ||--o| STAFF : identifies
  STAFF ||--o{ EVENTS : owns
  PEOPLE ||--o{ EVENT_CONTACTS : participates
  EVENTS ||--|{ EVENT_CONTACTS : includes
  EVENTS ||--|{ FUNCTIONS : requests
  EVENTS ||--o{ FOLLOW_UPS : plans
  EVENT_CONTACTS |o--o{ FOLLOW_UPS : receives
  STAFF ||--o{ FOLLOW_UPS : handles
  STAFF ||--o{ EVENT_HISTORY : acts
  EVENTS ||--|{ EVENT_HISTORY : records
  FUNCTIONS ||--o| FUNCTION_CHOICES : requests
  FUNCTIONS ||--o{ STAYS : includes
  EVENTS ||--o{ VISITS : records
  STAFF ||--o{ VISITS : logs
  EVENTS ||..o{ VISIT_APPOINTMENTS : arranges
  VISIT_APPOINTMENTS o|..o| VISITS : completes
  EVENTS ||--o{ QUOTE_OPTIONS : compares
  QUOTE_OPTIONS ||--|{ QUOTE_VERSIONS : revises
  EVENTS ||..o{ OUTCOMES : decides
  QUOTE_VERSIONS o|..o{ OUTCOMES : preserves
  EVENTS ||..o{ SOURCE_PHOTOS : retains
  PEOPLE o|..o{ WHATSAPP_MESSAGES : verified_identity
  EVENTS ||..o{ BOOKING_REFERENCES : verifies
  BOOKING_REFERENCES ||..|{ BOOKING_COVERAGE : covers
  FUNCTIONS ||..o{ BOOKING_COVERAGE : identifies
```

## Shipped tables

UUID primary keys remain stable across edits. Foreign keys restrict deletion except for children owned entirely by their parent.
All creation through the app is attributed to the approved actor. The creation
entry covers the initial contacts and functions. Later child edits must append
their own activity.

| Table | Meaning and constraints |
|---|---|
| crm_staff | Unique Auth UUID, display name and explicit active approval. Admin-provisioned. Spelling variants such as Tejas/Thejas cannot grant access. |
| crm_people | Full name and indexed non-unique E.164 phone. Multiple people may share a number. |
| crm_events | Owner staff ID, date received, channel, referral, legacy form number, bride name, notes, customer budget, current quote pointer and quoted amount in paise, next promise, stage and edit revision. Creator plus request UUID identifies a save. Hash preserves the original command fingerprint. |
| crm_event_contacts | Current event/person membership with a unique pair, relationship and primary flag. Exactly one primary per saved event. |
| crm_functions | At least one per event. Stable ID, insertion position, name, optional exact date or month, local times, guests and notes. |
| crm_follow_ups | Each reminder has task text, due instant, event, assigned rep and creator. Completion and deletion each record actor and time. Outstanding means both completed_at and deleted_at are null. The generated linked_recipient_id enforces the same-event contact for open structured work. |
| crm_visits | Each completed visit has a permanent number within its event. Actual time, recording staff, recorded time and optional note. A staff member’s request UUID makes a retry safe. |
| crm_event_history | Append-only for app callers. Event, kind, actor, server time and details such as revision or affected reminder IDs. |
| crm_quote_versions | Immutable event-level terms, including amount, GST, inclusions, priced extras, refundable deposit and terms, other terms, private revision note, actor and time. Imported estimates identify their origin and have no invented staff author. |
| crm_function_choices | One optional row per function, removed with it. Ordered venue names, independent service answers and service notes. |

### Function choices

CRM functions use Blue House, Glass House, Annex, Meadow Lane, Le Chalet,
Villa Armati and Daffodil. They describe a request. Booking availability and holds are
independent. Each function has its own DJ, kitchen, valet, beach setup and
overnight stay answers. Each answer is `yes`, `no`, `unsure` or null for an
unanswered question. Booking coverage belongs to the stable function ID and is independent of service answers.

The form and API use a complete `choices` value when supplied. Legacy creates
omit it to preserve their retry hash. Editing such a function in the new
form can create a row with no selections and all answers unanswered. The owning
save adds the choices after inserting the functions in the same transaction.
Replays skip this step. Matching uses the same ordered names. Schedule notes
stay on the function. Functions have no service notes; the database discards
that key from an older server.

**Daffodil rollout (BH-96).** Have staff finish open drafts first. Apply the
venue migration, deploy the updated CRM, then reload existing tabs before
allowing new writes. Older readers reject choices containing Daffodil. Once
staff have saved that venue, keep reader support in place during any rollback.
Rolling back the app alone would make those events unreadable.

The sole overnight answer is `crm_function_choices.stay_requested`. An
explicit Yes stays in the function editor. Neither the answer nor a tick
on a paper form creates another record. Guests, venues and dates describe
the function. Saving a service change preserves any previously stored
schedule notes. Undo restores the original function and choices.

### Function dates

Keep a real calendar day in `event_date` or a four-digit year and month in
`event_month` as `YYYY-MM`. Two nulls mean **Not decided**. No backfill is
needed. Time-only answers from older forms survive unrelated edits and
Undo, including reconfirming an unchanged Not decided answer. Only a saved
exact day can receive new start or end times. Changing to month-only or
downgrading an exact date clears both. Overnight service is independent.

Intake copies only the previous function’s date when a rep manually adds
another function. Read the previous row in insertion order, even when the
cards have been sorted. Import every scanned row independently. A scanned
month needs an explicit year. Corrections take precedence over rereads.

Events shows each inquiry once. Use its earliest upcoming day or month in
India, with real days before month-only answers in the same month. A month
stays upcoming through its last day. Keep an open inquiry with elapsed dates
and an undecided function in Date not decided. Preserve past sections for
other elapsed dates. There is no automatic reminder or stage change.
Date status matches any selected status on any function, alongside the
existing search, staff, stage and visit filters. Keep the complete inquiry
when a single function matches. List and detail reads finish truncated
function lists at the same event revision before displaying them.

Omitted month keys preserve original edit and receipt semantics. Include
the month in match review only when known. Apply the additive CRM migration
before clients can send month answers. Leave the schema in place during
an application rollback to preserve those answers.

### Availability on saved functions

Event details requests a fresh [Booking check](../../spa/src/utils/lib/crm/availability.server.ts)
with the staff-only coverage list. The server reads the saved event revision
and checks each function ID and venue against `find_booking_conflicts`.
India-local times include the start and exclude the end. A reservation
ending at 4 pm leaves a 4 pm start free. A guest count never changes
occupancy. A missing date, venue or time, an uncertain end day and an
unmapped venue such as Annex or Daffodil cannot establish availability.
Keep both in the inquiry editor. A function that includes either venue
cannot be held, even when the other requested venues are available.

Compare the conflict results with the actual Event or Stay periods staff
can see in Booking. Missing backfill, mismatching periods, competing
reservations or an unresolved link require review. A failed check clears the
last result. A failed availability check never enables a new hold.
It leaves existing coverage intact.
Treat repeats of one property within a period as a single occupancy.
Require timestamps with explicit offsets. Where neither a calendar
window nor usable periods can bound a blocking reservation, every
potentially affected check needs review. A valid, separate period
still allows independent checks at other times.

Only a verified current mapping supports “Held for this event”. A current
mapping on another event supports “Held for another event”. An unassociated
hold stays “Held in Booking”, even if the contact and schedule match. The
holding rep comes from the Booking version that began the current
Preconfirmed period. The read-only sheet omits customer and financial
details. A confirmed reservation opens the protected staff route.

This check never reserves inventory, changes coverage or closes work.
Booking still owns all reservation writes.

### Verified Booking coverage

Booking owns inventory and its reservation history. Event details calls
[the CRM reservation endpoint](../../spa/src/pages/api/crm/booking-links.ts)
as an active staff member. A review is read-only. It signs the event
revision, staff identity, existing coverage, customer, exact functions,
venues, periods and effects on open work. Submit that review only after
the rep confirms. The server locks the event, locks linked reservations
in numeric order and rechecks eligibility before calling Booking's
in-transaction operation. Booking serializes competing saves and checks
the original reservation revision. Use a READ COMMITTED transaction.

**Hold date** reviews one saved function on an open inquiry. Require an
exact day, both times in the same day and a mapping for every selected
venue before offering a hold. Use the primary event contact. A missing
guest count can be saved with the hold. Zero is a valid count. It creates one Preconfirmed Event
covering all selected venues, verifies the returned ID and inventory, then
associates that exact ID. It never copies the CRM quote, notes, scans or
stay requests into a reservation. A partial hold leaves the inquiry and
reminders open. Full verified coverage converts it and closes outstanding
follow-ups and planned visits once.
If the final hold would complete the mappings but another reservation
cannot be verified, require a fresh check before accepting it. Do not
close work on a later read or ordinary edit. If the requested guest
count changes, show the different Booking count alongside the request.
Changing the inquiry does not edit the reservation.

**Release hold** lists every affected function, venue and date before the
rep commits. Require current, unambiguous coverage of the whole reservation
by the same event and a fresh Preconfirmed status. A name or phone match
alone cannot establish ownership. Every occupied venue must be mapped
on each India-local day it occupies. An end at midnight excludes the
following day. Booking appends an Inquiry version that
frees the dates and preserves reservation history and financial records.
CRM retires only the reviewed coverage, records the actor and time, and
retains inquiry notes and all unrelated mappings. When a converted inquiry
loses coverage, reopening requires an owner and a new follow-up. Prior
closed work stays closed. Keep hold discards the review.

The CRM-private `booking_references` table records the Booking ID, event,
verified status, staff member and time. `booking_coverage` maps each reference
to its functions. Current mappings protect their schedules and venues while
allowing service edits. Retired rows preserve the original function
ID and name. Keep older references. Recheck a single event contact's name
and phone and match the requested schedule against an actual Event or Stay
period in India time. An older request without precise times can show its
one clear verified period. Do not infer a release across ambiguous dates,
unmapped venues, extra periods or shared reservations.

If Booking ends coverage outside CRM, flag the affected functions for
review. A verified ended association on an open inquiry can be retired
alongside a new hold or schedule change. A converted inquiry can reopen
with a reviewed follow-up. Neither path releases unrelated inventory.
Merely editing a function or refreshing an older link never closes work.

The Booking mutation, coverage, history, event revision and
`booking_receipts` share one commit. After an uncertain response, check
the receipt under the event lock. A committed request returns its original
revision. A request delayed in authentication may still be waiting for
that lock. Before reporting a verified absence, record the old request ID
as closed for this staff member and event. Neither a delayed original nor
a replay can then write a reservation. Only after a fresh check of the
review can the rep explicitly retry the same decision with a new ID.
Repeated result checks use the original ID until the outcome is known.
The Booking app reads committed inventory directly. Any configured
background calendar synchronization starts only after commit.

## Planned tables and decisions

| Later feature | Dictionary |
|---|---|
| Visit appointments | Store plans separately. Link each appointment to at most one completed visit. Open appointments and reminders never count as completed visits. |
| Paper intake | source_photos links reviewed front and back private object keys to an event with upload attribution. Restrict storage and metadata to approved staff. No processing here. |
| WhatsApp | Mock only. Future authorized messages carry conversation, provider ID, direction, instant and verified person ID where known. Flag shared numbers without attribution. Only verified outbound messages advance last contacted. Missing access differs from empty history. |

New inquiry and Quote sent remain open with one owner and zero or more
outstanding reminders. Budget or a quote alone leaves the stage unchanged.
Only recording an externally shared quote advances to Quote sent. Declined
and No response are different decisions. Mark as lost closes the event and
clears open work in one transaction. Reopening a lost quote restores Quote
sent with a new next step and retains the old decision. Converted requires
verified coverage of every requested function. BH-31 creates New inquiries
only. Later operations own all stage transitions.

For example, Booking 501 is a verified Preconfirmed hold for Reception.
Mehendi and Wedding are unresolved, so the inquiry stays open with reminders.
A separate Confirmed booking 517 covers Mehendi and Wedding. Verify live
status for both references before conversion. Missing or cancelled holds
require review and preserve other links. Closing a review changes nothing.
Use the Booking ID, never the client link. Avoid a foreign key that would
change Booking deletion behavior. Booking owns availability, holds, confirmation,
cancellation, status and payments.

## App boundary

Use [the shared modules](../../spa/src/utils/lib/crm/) from the Pages Router.

- BH-1 checks the Supabase session then calls `getCurrentStaff(client)`. Null
  means no approval. Read errors are distinct from empty results. Clear private
  state at sign-out and discard requests started under any previous session.
  Recheck approval on focus or a permission failure. Use `listActiveStaff(client)` for owner and assignee choices.
- Review matches before committing either intake path. Selecting an existing
  person can still create a separate event. Only an explicit update decision
  appends to an existing event. The new event owner defaults to the signed-in rep.
- Send one request UUID per draft to `saveInquiry(token, input)`. The draft
  carries no reminders. Keep the draft on failure and retry the identical
  payload and UUID after a timeout. On success use `event_id` to reload with
  `getEvent(client, id)`, including history and completed work. A retry returns
  the same ID and replayed=true. Keep one key per staff member and draft,
  including across retries. Retain the submitted payload exactly until resolved.
  Never reuse a key for another inquiry. On a changed retry use
  `findSubmission(client, requestId)` to open the caller's committed event.
  Preserve any new edits separately until reviewed.
- `editNotes(token, eventId, revision, notes)` rejects stale edits and returns
  the next revision. Use `changeFollowUp(token, command)` for add, edit,
  complete, delete and restore. Supply a fresh request UUID for each change.
  Retry the identical command on a lost response to recover its receipt.
  The parent revision covers the whole event,
  including completions. Keep the notes draft across conflicts and reload the
  event before reconciling edits. An omitted notes edit is invalid. Use explicit
  null to clear notes. Contact order is primary first then stable ID.
- Stage writers must use `asStaff` and update the stage, updated_by and revision
  together. Closing an open event requires an active authenticated staff claim.
  The trigger records that actor and the new revision in `follow_ups_closed`,
  marks outstanding rows `closed_by_event` and leaves prior outcomes intact.
  Reopening needs new work. Never count retired rows as completed actions.
- `POST /api/crm/reopen` accepts the event ID, reviewed loss ID, revision,
  request UUID, owner and one new reminder. Under the event lock,
  `reopenInquiry` checks the latest loss by numeric revision and restores
  its previous stage. A quoted loss must match the immutable sent offer.
  No response can precede or follow a quote. The decision, owner change
  and new reminder commit together. Previously closed work stays closed.
  Retry the identical command after an uncertain response. The
  `inquiry_reopened` history row doubles as a receipt scoped to the event,
  actor and request UUID, even after another loss. The database enforces
  receipt uniqueness and immutability and snapshots the new reminder.
  Any partial Booking coverage stays linked. Reopening a converted event
  is a separate operation with its own coverage review.
- Map failures with `classifyCrmError`. Return only its safe category and
  optional field path. Distinguish invalid input, denied access, changed retry,
  stale revision, retryable outage and unexpected failure.
  Never send raw validation or database errors to the client.
- CR002 means input changed
  under a previously committed key. CR003 means reload stale or missing work.
  CR004 means select an active assignee or owner. 42501 means check access.

### Optional reminders

The staff gate holds a one-use in-memory handoff while navigating from intake
to Event details. Only a newly created event with a fresh receipt opens the
sheet. An append or replay never prompts. Saving or dismissing a reminder
cannot undo the event. The Today list uses the assigned rep, India midnight
and genuine completions during that day. Stage retirement is excluded.

The server derives the assignee from verified staff. Edits retain that assignment.
Add and edit require visible text and a future timestamp. The receipt check
precedes the clock and revision checks. Delete leaves an audited row. Undo
restores that row only for its deleting actor within a minute, on the same
open revision with an active assignee. The interface offers Undo for six seconds.

Keep action, note and recipient_contact_id for older rows, contact transfers
and reviewed reopen assignments. New simple reminders leave all three null.
The migration derives task text once and keeps original notes and historical
activity intact. Legacy request parsing exists for receipt recovery only.
Finish in-progress drafts and refresh older tabs during rollout. Both SQL
writers reject fresh embedded work after checking receipts. New task text
is limited to 2,000 characters. Backfill keeps longer historical text intact.
Completed structured work uses the historical recipient snapshot because
the active contact link is released on completion.

Normalize Indian mobile input with region IN, including local ten digits,
leading 0 or 91. Use + or 00 for international input. Validate with phone
metadata and store canonical E.164. Accept mobile and fixed-line-or-mobile
types where the numbering plan cannot tell them apart. Reject known landlines
and toll-free numbers. Trim names and optional text. Blank optional intake
answers become null. SQL enforces canonical shape. A number
does not prove identity or reachability. Dates are YYYY-MM-DD calendar values,
times are India-local HH:mm. The parser accepts PostgREST HH:mm:00 too. Send reminder instants with an explicit offset
and display all timestamptz values in Asia/Kolkata regardless of device zone.
For example 18 Dec 00:05 IST falls on 17 Dec UTC. Store exact INR amounts in
integer paise within JavaScript's safe range. ₹1.05 is 105 paise. Null means
unknown, different from ₹0, zero guests or No.

### Event pricing

The event owns one optional quote for all its functions. `pricing.ts` converts
INR text to integer paise. A blank price leaves the quote absent. Zero is a
price. The single `current_quote_version_id` on `crm_events` and the
same-event, same-amount foreign key make `estimate_paise` the list projection
of that version. Both are null together. Never derive the price from a
customer budget, the newest revision or an earlier send.

`saveMatchedInquiry` uses `applyInquiryPricing` inside the parent staff
transaction, before committing the receipt. The resolved-contact create
command uses the same operation. Intake fills empty fields only. A rep
adding an incoming price to a matched event with a quote must confirm
keeping the existing quote or create a separate event. Check the match
snapshot, revision and choice again on the server. The original command
fingerprint includes every submitted term even if the saved price wins.
Replays skip all writes. An appended inquiry keeps its own notes in history.
Only the notes editor changes existing event notes.

For deliberate edits, POST `eventId`, `revision`, `budget_paise` and, when
present, one complete `quote` to `/api/crm/events/pricing`. Null clears the
budget. Events have no next-step promise; the database discards that key from
an older server. Omitting the quote
keeps the saved price. The server locks the event, verifies the revision,
compares every term including ordered extras, and appends a version only
when terms changed. A stale editor shows the latest terms for review.
Retry recovery requires the full intended terms and budget to match.
A staff note belongs to its own revision. Editing an amount never adds GST,
extras or deposits to it, changes the event stage or sends a message.

### Earlier quotes and drafts

Migration `20261217190000` preserves version IDs, actors, terms and original
sent snapshots. Explicit current pointers win, including older revisions.
A standalone estimate becomes a marked imported version. History shows
undated estimates after dated offers. Earlier offers may have been alternatives,
so Progress updates remain the source of truth for terms recorded as sent.
Where earlier offers exist without a pointer, preserve all versions and any distinct estimate,
set `quote_needs_review` and leave the current amount and pointer empty.
Staff can inspect history, enter confirmed terms and explicitly confirm
the price. No send can be recorded before that. See the
[local recovery rehearsal](../../supabase/README.md#crm-upgrade-rehearsal).

The intake draft lives in its browser tab. `legacyInquiry.server.ts` retains
the old normalized shape only to check the submitting staff member’s
original receipt, including retired contact and overnight values. A new
submission can import a standalone amount or a single explicitly selected
offer. An older editor auto-selected the first offer, so even a valid selection
cannot authorize discarding the others. Fresh multi-offer drafts, conflicting
totals, invalid selections and uncommitted overnight details require review.
An older editor cannot approve excluding a price on a matched, already priced
event. Keep the draft and review it in the current editor before saving.
Older pricing and function edits cannot write retired fields.

Migration `20261217190100` puts the quote state in the match snapshot. An
incoming quote can fill an empty event. A current quote or unresolved history
requires the rep to agree to omit the incoming terms. The save checks the
decision against the locked revision. A budget-only change leaves any
outstanding review in place.

For a sent quote, call `readCurrentOffer(db, eventId)` after locking the
event and checking its revision. No current quote returns null. The customer
snapshot includes the exact version ID and excludes budget, staff notes,
revision commentary and promises.

### Authority and concurrency

All approved staff can read all CRM rows through RLS. Browser roles cannot
mutate them. Public helpers resolve the caller's active staff ID or row and recover the
caller's submission ID under RLS.
Server code verifies the token with Auth, sets the subject transaction-locally
and rechecks membership in private SQL operations. The server connection can
bypass RLS, so every new operation must check its actor. Transfer open event ownership and resolve outstanding reminders
before deactivating staff. The existing Booking policy allows authenticated
accounts to read Booking. Existing Booking API routes also allow authenticated
users with an Auth record to create, edit and delete bookings. Only provision
identities trusted with that authority. Revoking CRM alone leaves Booking access
intact. CRM approval
does not narrow or extend that existing policy.

Before any non-local rollout, back up existing contact handling answers and
apply the database migration before deploying the app. Older tabs can still
submit answers. Only the retry hash reflects them, never new contact or history rows.

The unique creator/request key serializes duplicate submissions. The hash
covers normalized jsonb including array order. Creating people, associations,
functions and history shares one commit. Edits take the parent
event lock before changing work. Under READ COMMITTED a waiting completion
rechecks outstanding work after the competing transaction commits. Every
future change affecting this invariant must lock the same parent first.
Deferred constraint triggers check final membership, primary, function and
work counts. No external effects occur during save.

### Completed site visits

A row in `crm_visits` records one actual visit. `visited_at` is the actual
instant selected by staff in India time. `recorded_at` is the database time
of the write, also used for activity ordering. Each event’s visit numbers
are permanent in recording order. The history section sorts by actual time,
then number, newest first. Logging an older visit leaves existing numbers
unchanged. A follow-up with action Visit does not count as an actual visit.

Pass the signed-in CRM bearer and `{event_id, request_id, visited_at, note}`
to POST `/api/crm/visits`. Each new log gets a random request UUID. Retry
that exact command on an uncertain result. Keep the command in the staff
screen and only the opaque request ID in tab storage scoped to staff and
event. Use the same ID after reload if the write is still unresolved.
Optional notes accept up to 2,000 characters, matching Progress.
The server derives the actor and
locks the event. A replay returns the original visit ID and number without
changing the revision or history. A changed replay fails with CR002.
Two independent visits can have identical notes and times.

Scheduling can call `crm_private.record_visit(target, submission, visited,
notes, 'visit_completed')` in its completion transaction. Lock the parent
event first and guard the appointment against a second completion. Link it
to the returned `visit_id`. The function already appends history and
increments the revision. Keep upcoming appointments out of this table.

Use `readVisits` for the detail section. The timeline embeds
`crm_visits(count)` on each page. For separate projections,
`loadVisitIndicators` takes event IDs and returns a map of counts via RLS-protected
parent reads. A missing key indicates unavailable data. A visible event
with no visits has a count of zero. Scheduling supplies the separate
scheduled flag when appointments are available.

### Contact changes

Use `changeContact(token, command)` through POST `/api/crm/contacts`. A saved
contact key is the event membership ID. A person ID alone cannot select a
contact for an edit, reminder or removal. The mobile editor uses the same
fields for a draft and a saved contact. Calls open a separate E.164 dialer
link and have no write side effects.

- Add checks the normalized number under the same ordered transaction locks
  as inquiry matching (hash seed 6). If there are candidates, the response
  lists their IDs and names without changing the event. Return the reviewed
  list and choose one ID or explicitly send null for a different person.
  Changed candidates require another review. Reuse never edits the person.
- Edit applies to one event. When correcting a shared name or number, keep
  the other events on the original person and keep this event's membership
  ID stable. A primary change preserves the previous member and every
  reminder recipient. A corrected number can belong to someone else. It
  never silently links to them. Use Add and confirm to reuse another identity.
  The older primary-only HTTP section command also calls change_contact with
  the primary guard enabled. New screens use the contact command directly.
- Unlink rejects the primary. Supply a new same-event recipient for each
  outstanding reminder addressed to the departing contact. Their IDs must
  match the complete set under the parent lock. The transfer and removal
  commit together. Keep completed work unchanged. For a former recipient,
  join its original recipient_contact_id to the contact_id in the event's
  contact_unlinked history details. The before field retains the membership
  including person ID and role, and moves records each replacement. Read name
  and before_phone_e164 from this entry for the identity at removal. A later
  change to a remaining event can correct the person record in place. Do not
  infer the number at the time of a call from the current phone.
- The event read compares embedded contacts and reminders with their counts.
  It retrieves any missing pages at the original revision. Do not submit a
  transfer plan using a partial read or mixed revisions.
- Each change checks event revision, increments it once and adds activity
  with the verified staff actor. A lost-response retry cannot duplicate an
  addition. On a stale response, retain the draft until staff reload and
  inspect the current event.

### Event activity and private notes

Each writer inserts one `crm_event_history` row for its decision in the same
transaction. Use the affected event, the current verified staff ID and the
database default for `occurred_at`. Serialize changes under the event lock.
For edits include the resulting revision and snapshot the values needed to
explain the change later. Use stable IDs for the specific records involved.
The [activity presenter](../../spa/src/utils/lib/crm/activity.ts) reads these
details in ascending `occurred_at, id` order and shows India time. Extend the
presenter and its tests alongside new writers. Unknown fields stay private.

| Kind | Details used in Progress updates |
|---|---|
| created, notes_edited, inquiry_edited, contact_edited | Actor and time are on the history row. |
| inquiry_added | Summarize the incoming bride_name and preserve form_number in older history entries. Full Progress updates also shows inquiry.notes and the relationship in each reported_roles entry. |
| quote_edited | Current and prior version IDs, amounts, changed pricing keys and event revision. A quote first filled by a matched inquiry identifies its source without private terms. |
| contact_added, contact_unlinked, primary change | Name at the time of the change and count of moved follow-ups when applicable. Never display raw phone snapshots or transfer IDs. |
| pricing_edited | Changed field names only. Keep amounts, promises and notes in their own sections. |
| function_added, function_edited, function_deleted, function_restored | function_id, name |
| follow_up_added, follow_up_edited, follow_up_rescheduled, follow_up_completed, follow_up_deleted, follow_up_restored | follow_up_id, revision, assignee, before and after snapshots. Preserve earlier follow_up_assigned entries and replacement snapshots next_id and next. |
| follow_ups_closed | follow_up_ids, stage |
| owner_changed | owner_staff_id |
| inquiry_reopened | stage, owner_staff_id, follow_up_id, work |
| visit_scheduled, visit_rescheduled | appointment_id, scheduled_at, previous_scheduled_at, note |
| visits_closed | appointment_ids, stage |
| visit_logged, visit_completed | visit_id, number, visited_at, note |
| quote_sent | quote_id, amount_paise, terms as display text |
| quote_declined, inquiry_declined, no_response | quote_id, amount_paise, gst, reason and note |
| stage_changed | stage, reason, note |
| progress_note | body, request_id for standalone submissions |

The history insert trigger captures the action, recipient name, assignee ID
and due time in `work` and `next` before a later edit can change them. Earlier
ID-only rows label any live reminder details as current. The paged
`readHistory` query runs separately from ordinary event details.

An additional inquiry leaves the original event notes and existing roles
unchanged. A newly linked contact gets its role on the event. For a contact
already linked, the writer records the supplied role fields when at least
one differs. Resolve each report by its event contact ID, never by phone,
primary status or reminder recipient. Every writer that changes or removes
a membership's identity must record the previous name in `details.name`.
Use that evidence for the name at the time of the inquiry. If it is missing,
keep the report without guessing a name. Use a short contact reference when
names match on the event at the time of the call or across roles reported
on separate calls. Keep each successful history read paired with its event
context during a refresh. Load newer event details before using a newer
inquiry to identify a contact.
Older inquiries may have no role reports or contain extra private fields.
Keep incoming notes and roles out of Latest updates, lists and reservation reviews.

`POST /api/crm/progress` accepts only event_id, request_id and body. The staff
member's request UUID identifies one attempt across retries. Reusing it with
different text or another event returns CR002. Submitting the same words
intentionally uses a fresh ID. Notes only append to history. They leave the
editable fields and revision unchanged.

On intake, keep optional `progress_note` separate from event notes and from
sales terms. Include it in the enclosing submission fingerprint. Call
`saveIntakeProgress(db, saved, event.progress_note)` inside the existing
transaction after applying pricing and before recording the receipt. Skip replays. Never copy the note into
an inquiry snapshot, reservation, external message or customer response.

### Individual functions

Intake keeps the whole keyed function in its draft until the event is saved.
Use the stable key for editing. Use the ordered view for numbering only.
Known dates sort first, with start time and insertion order breaking ties.
A saved row's position is its insertion order and may have gaps.

For a saved event, POST one change to `/api/crm/functions` with the staff
bearer token, eventId, revision and action. Add takes a value. Edit takes a
functionId and the complete schedule, including both `event_date` and
`event_month` with nulls for cleared answers.
The editor also sends a complete `choices` object. An older client can omit
that object to keep the saved choices unchanged. Delete and restore take only the functionId alongside the event
target and action. Use the returned revision for Undo. A stale revision
requires reloading the event, including after an ambiguous network failure.
Never retry an add with a newer revision without checking the saved list.

The private operation serializes on the event and changes one function,
the event audit fields and history together. The last saved function cannot
be removed. Draft Undo reinstates the same object. Ordinary saved Undo offers five
seconds after confirmation and restores the original UUID and position from
a private snapshot. Only the deleting actor at that revision can restore it.
The server allows a minute for delivery and refresh. Expired snapshots are
ineligible and cleared on subsequent removals. History keeps the function
ID, name and revision. The private `change_function_with_choices` operation
locks the event before saving choices into the same private Undo record.
It reads that snapshot before restore consumes it. It writes choices back
only if the actor, revision, ID and deadline checks succeed. The original
`change_function` signature routes through the same operation for older servers.
`change_function_schedule` is internal to that operation. Preserve Booking
references independently of any change to a function.

The one exception is removing the last uncovered function when all others
are verified. The delete sheet explains conversion and gives five seconds
to undo before sending a single removal and conversion request. Switching
away, hiding the page, a staff or coverage change, or a delayed timer
cancels the pending action. On return, show cancellation or check an
already sent request by its staff-scoped receipt ID. Never send a stored
decision on return. An uncertain result must be checked before retrying.

The snapshot stores the composite row type of `crm_functions`. Keep
per-function choices in child tables keyed by the function UUID. If changing
the parent column types, migrate the private snapshot representation first.
The early last-function check gives direct callers an immediate error. The
deferred event constraint remains the final safeguard for all writers.

### Recording an external quote

`recordSentQuote` previews and confirms an existing offer. Both requests
use the saved event revision and read the current offer under the event
lock. The server signs the preview with a purpose-specific key derived from its
existing signing secret. The fingerprint covers the actor, event, revision and complete
customer-facing snapshot. A change to GST alone requires a new preview.
The browser supplies a request UUID on confirmation. Keep that UUID for
retries of the same confirmation, including after an uncertain response.
On reopening, preview may include that UUID as `retry_id`. Check the
actor’s receipt first, returning the original result without another write.

The stage, edit revision and one immutable `quote_sent` activity commit
together. Ownership and reminders remain unchanged. Each activity carries
its own ID as `details.quote_id`, `previous_stage`, `stage`, `revision`,
`amount_paise`, display `terms` and the structured `snapshot`. Its timestamp
is when staff recorded the send. Later outcomes should use the latest
sent revision for that event, even if staff have since edited the quote.

## Record a loss

Only **Mark as lost** submits to `POST /api/crm/outcomes`. The staff transaction
in [markEventLost](../../spa/src/utils/lib/crm/outcomes.server.ts) locks the event
and checks the expected revision. It verifies the displayed quote ID against
the latest sent revision and takes the amount and GST from that offer.
A New inquiry has null quote ID, amount and GST until the first recorded send.

The immutable history entry is also the receipt for this event, staff member
and request UUID. A matching retry returns the original decision. A changed
retry fails. The entry, stage, revision and retirement of outstanding work
commit together. Existing contacts, offers and completed work stay in place.

For reopening a Lost event, read the latest of `quote_declined`,
`inquiry_declined` and `no_response` under the event lock by descending
numeric `details.revision`. Use `previous_stage` for all three. No response can
occur before or after a quote and has a null reason. The loss preserves
`owner_staff_id`. Verify the selected owner is active and install new work
when reopening. Retain all prior decisions and their original quote references.
