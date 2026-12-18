# Production reference

## Vercel

- Project `beachhousebooking-hr`, team scope `bluehouse-f4244860`. Pass
  `--scope=bluehouse-f4244860`; the CLI's default team is a different one.
- Live URLs: Booking https://beachhousebooking-hr.vercel.app and CRM
  https://bluehouse-crm.vercel.app, both on this project (no custom domain).
  `vercel.json` routes by host, so check both after shipping: `/crm` on
  Booking and other paths on CRM redirect to the owning host.
- Node 26.x. Preview builds share production settings, including the
  database, so treat a preview as production.
- `vercel link` and `vercel env pull` write production secrets. Run them in a
  private folder outside the checkout, such as `~/.beachhouse-private`, and
  delete the `.env.local` that linking creates straight away.
- Settings changes only take effect after a rebuild:
  `vercel redeploy <current production deployment URL> --scope=bluehouse-f4244860`.
- Roll back: `vercel alias set <previous deployment URL> beachhousebooking-hr.vercel.app --scope=bluehouse-f4244860`.
  `vercel rollback` refuses targets it doesn't count as having served production.

## Database

- Production runs **PostgreSQL 15.1**; local development uses 17.
- Vercel's `DATABASE_URL` uses the transaction pooler on port 6543. For dumps,
  `supabase migration repair` and `supabase db push`, use the same URL on port
  5432. It signs in as `postgres`, which is not a superuser.
- Run the CLI as `npx --yes supabase@2.110.0`, from a folder that holds the
  branch's `supabase/` directory.
- The backup script's own restore check fails with "anon is a reserved role".
  The dumps are fine. Verify them by hand as below.
- A pg-delta "failed to cache migrations catalog" warning after `db push` is
  harmless.

## Rehearsal on a production copy

Use `public.ecr.aws/supabase/postgres:15.1.1.78` and connect as
`supabase_admin`.

1. Load `roles.sql`.
2. Revoke the image's default `public` grants to `anon` and `authenticated`
   for tables, sequences and functions, owned by both `supabase_admin` and
   `postgres`.
3. Load `schema.sql`, then `public-data.sql` without its
   `SET transaction_timeout` line.
4. Replace `auth.uid()`, `auth.role()`, `auth.jwt()` and `auth.email()` with
   production's definitions.
5. Restore the default grants for `supabase_admin`.
6. Copy `supabase_migrations.schema_migrations` from production.
7. Check booking row counts against the export and confirm no orphan rows.
8. Use `?sslmode=disable` in the copy's connection URL.

After this, table and function permissions match production exactly. The
database tests need active `crm_staff` rows linked to `auth.users`.
`booking_conflicts.sql` fails on real data because it assumes an empty
bookings table.

## Staff sign-in

- Booking's `/login` accepts Indian numbers only. CRM sign-in accepts India
  and the United States.
- Approve CRM staff with a `public.crm_staff` row (`auth_user_id`,
  `display_name`, `active`).
- Twilio Verify is inactive, so phone sign-up cannot send codes.
