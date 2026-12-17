# Local Supabase project

This directory contains the version-controlled baseline for the hosted
Supabase project.

## Captured locally

- Public database schema
- Public enums and tables
- PostgreSQL RPC functions
- Grants and default privileges
- Storage bucket declarations
- Local Supabase service configuration

The initial remote schema snapshot is stored in
`migrations/20260730000000_remote_schema.sql`.

## Intentionally excluded

- Production table rows
- Auth users and identities
- Storage objects
- Database passwords, API keys, JWT secrets, and provider credentials

Supabase-managed schemas such as `auth`, `storage`, `realtime`, and `vault`
are provided by the local Supabase runtime. Only project-owned objects and
configuration should be maintained here.

The hosted project currently has no deployed Edge Functions.

## Browser booking reads and RLS

`20260802010000_secure_direct_booking_reads.sql` makes booking reads available
directly to signed-in Supabase users without granting browser write access. It
enables RLS on `bookings`, permits authenticated reads of booking and financial
records, denies anonymous access, and exposes only the latest booking snapshot
through the security-invoker `booking_current_details` view. Historical
versions are loaded on demand through the similarly protected
`booking_history_details` view.

Create, update, and delete operations continue through the Vercel API. The
legacy `cmd_exec` table is denied to API roles, and reporting functions are
executable only by authenticated users and the service role.

Browser-measured booking read timings are sent after rendering to the
authenticated `/api/client-performance` endpoint and emitted as structured
`booking_read_performance` entries in Vercel runtime logs. No metrics table is
created.

## Booking occupancy rollout

The `20260730010000_booking_occupancies.sql` migration creates normalized
property occupancy storage plus the conflict and audit functions. It
intentionally does not add the final no-overlap exclusion constraint yet.
Only Confirmed and Preconfirmed bookings create occupancy rows; incomplete
Inquiry and Quotation records do not block inventory.

Safe production rollout:

1. Apply the occupancy migration.
2. Run `npm run db:backfill-occupancies` from `spa` as a dry run.
3. Reconcile every malformed Confirmed or Preconfirmed legacy booking.
4. Run `npm run db:backfill-occupancies -- --apply`.
5. Run `npm run db:audit-conflicts`.
6. Resolve or explicitly approve existing conflicts.
7. Move `pending_migrations/booking_occupancies_no_overlap.sql` into
   `migrations` with a new timestamp and apply it.
8. Deploy the application validation change.

Before the occupancy table exists remotely, use
`npm run db:audit-pre-migration` to generate a read-only audit from the
latest booking JSON. Generated reports are ignored because they contain
customer information.

## Booking financial rollout

The `20260730122310_create_booking_financial_tables.sql` migration creates
normalized cost/tax items, payments, security deposits, and a derived totals
view.

Safe rollout:

1. Run all application and migration unit tests.
2. Apply `migrations/20260730122310_create_booking_financial_tables.sql`.
3. Deploy the compatibility application. It reads normalized rows when
   present and otherwise reads version-1 legacy financial JSON.
4. Run `npm run db:backfill-financials` from `spa` as a dry run.
5. Review every reported malformed value.
6. Run `npm run db:backfill-financials -- --apply`. The command refuses to
   apply when issues exist unless `--skip-malformed` is explicitly supplied.
7. Run `npm run db:backfill-financials -- --verify` to reconcile database row
   counts and monetary totals against the latest legacy JSON.

The backfill uses only the latest booking JSON snapshot. Costs and tax receive
the booking property only when the booking has exactly one property; zero- and
multi-property legacy bookings remain unassigned. Every new application cost
or tax requires a property.

New application snapshots use encoding version 2 and contain no costs, tax,
payments, deposits, or financial totals. Older JSON history remains unchanged.
The backfill locks and rechecks each booking before replacement and skips
version-2 bookings, so it cannot overwrite financial rows written by the new
application while migration is running.

## Background Google Calendar synchronization

Booking create, update, and delete requests commit Supabase first and release
their database connection. Vercel `waitUntil()` then synchronizes Google
Calendar from the captured before/after booking snapshots without delaying the
HTTP response.

Calendar-visible changes use deterministic IDs for new Google events, direct
patches for existing events, and bounded concurrency across properties. A
Calendar failure is logged in Vercel but is not retried automatically; Supabase
remains the authoritative booking database.

For serverless database connection reuse, prefer a Supabase transaction-pooler
connection string in `DATABASE_POOLER_URL`. `DATABASE_URL` remains the
fallback.

## CRM development

See the [CRM model and app contracts](../docs/architecture/crm-data-model.md).
Use the repository root, Node 24, local Docker and synthetic data only.

```sh
node scripts/worktree.mjs setup
node scripts/crm-db.mjs types
node scripts/crm-db.mjs test
node scripts/worktree.mjs check
node scripts/worktree.mjs build
```

Stop this checkout's Dev before Setup. Setup leaves the database ready and
idle. Dev starts it on fresh loopback ports. Both apply pending migrations
and seed once per fixture marker. The two approved synthetic phone accounts
end in 002 and 003 instead of the Booking demo's 001 and use the same public
local password documented in the root README. The Booking demo remains
unapproved for CRM. Do not use these fixtures outside the local runner.

The types and test commands each create an independent disposable local
stack, migrate it from scratch and remove only their own temporary resources.
Types regenerates the CRM PostgREST read rows in
`spa/src/utils/lib/crm/database.types.ts` from the local catalog. Review the
diff alongside the handwritten input schema. Test checks drift, repeats setup,
runs every SQL suite under `supabase/tests/database` (including Booking),
then exercises Auth, HTTP reads, server commands and two-connection races.
It also checks demo identities and messages after releasing the network and
restarting the database. Neither command needs Dev running.

Before merging any CRM schema or interface change run the separate database
test command as well as Check and Build. Check alone skips the database.
Apply core, operations, then session and history in filename order. Dependent features start after both migrations,
choose unique later UTC timestamp prefixes and resolve ordering collisions
before integration. Coordinate changes to shared functions with their owner.
Append a new migration for changes already applied anywhere. The worktree
runner sorts filenames, tracks them once and runs each in one transaction.
Keep CRM-only tables prefixed, enable RLS and revoke defaults explicitly on
every table and function. Never edit Booking migrations or shared privileges.

On failure, the failing migration rolls back. Leave previous applied files in
place. Disable affected CRM access by revoking authenticated reads on the
named CRM tables and execute on the public helper, and disable server entry
points. Preserve rows and history. Back up and verify a restore before any
destructive repair. Apply a forward corrective migration, regenerate types,
run the clean suites and restore only intended grants. Never drop shared schemas,
reset Booking, or archive a developer database to run these tests.

### CRM upgrade rehearsal

Run `node scripts/crm-db.mjs upgrade` from the repository root for BH-101.
The command owns a disposable database. It applies the earlier migrations,
loads synthetic prior offers, sends, overnight answers, details and Undo,
then runs [the inventory](audits/pre_migration_crm_event_quote.sql). The
report contains only counts and catalog metadata. Use the separate `test`
and `types` commands above for fresh installs and generated types.

Migration `20261217190000` takes exclusive locks and copies the affected rows
into `crm_private.bh101_recovery` inside the migration transaction. It compares
the copy in both directions before retirement. No API role has access.
The rehearsal checks recovery against independent typed temporary tables,
rolls both BH-101 migrations back after the drops, compares the earlier state, then
applies it through the ordinary ledger twice. It verifies sent history,
answers, Booking records, reconciled amounts and flagged events.

For recovery in a restricted isolated copy, use the earlier table definitions
and the owner-only `jsonb_populate_record` procedure in
[the rehearsal](../scripts/crm-upgrade.mjs). Sources `stay`, `option` and
`version` retain entire original rows. `event` holds pricing and the original
pointer. `undo` identifies the affected function and revision. Compare both
directions against a pre-change inventory before using recovered data.
Keep payloads out of application reads, logs and source control. A transaction
rollback restores the old schema before commit. After commit, reconcile any
new revisions separately before restoring a historical database.

The database owner controls recovery access. Keep this copy until the CRM
owner has reconciled flagged offers and verified the historical restore,
and the data owner has approved disposal under the applicable retention
rules. Any removal is a separate authorized change. Neither the migration
nor a subsequent restart removes the copy.

For a future approved rollout, coordinate a pause in CRM writes and retain
any open drafts for staff review. Inventory and back up the affected data,
verify recovery, then apply the two migrations in filename order in
transactions. The retiring server uses functions the first migration removes.
Run the matching app version with both migrations in place, refresh older
tabs after preserving unsaved information, and verify quote and intake
reads and saves before resuming writes. An already submitted command can
replay its original receipt. Never create a second event to bypass a blocked
older draft. These local checks do not deploy the application or database.
