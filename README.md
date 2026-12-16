# Beachhouse Booking

## Start a feature in T3 Code

Use Node 24, npm and Docker with Compose on macOS or Linux. On a Mac,
Setup starts Docker Desktop if necessary. On Linux, start the local Docker
daemon first. T3 Code's CLI must be available via `T3CODE_CLI_PATH` or
`~/.t3/bin/t3` for automatic archive detection.

1. Create a **Worktree** thread. Keep **Start from origin** on for independent
   features. T3 fetches the latest `origin/main`. For dependent work, commit
   the prerequisites and choose the local parent branch with that switch off.
   If the remote branch lacks the worktree scripts, use a local `main`
   containing the setup commits with **Start from origin** off.
2. Wait for **Setup**. The first run downloads Docker images. Each checkout
   gets a separate npm install, database volume, signing key and network.
3. Run **Dev** and open the printed login link. Use **9000000001** and
   **SunnyCove-47!**. These are public local test fixtures. The four example
   stays cover Inquiry, Quotation, Preconfirmed and Confirmed. Repeating
   Setup or Dev preserves edits and does not duplicate deleted samples.

On a new machine, import the project's actions in **Project settings →
Actions → Import from t3.json**. Keep the project default set to Worktree.
Run these equivalents from the repo root in a terminal.

| T3 action | Command | Effect |
| --- | --- | --- |
| Setup | `node scripts/worktree.mjs setup` | Install from the lockfile, apply migrations, start and seed the local database. |
| Dev | `node scripts/worktree.mjs dev` | Ensure the database is ready and start Next in the foreground. |
| Check | `node scripts/worktree.mjs check` | Run lifecycle tests, Vitest, TypeScript and Next lint. |
| Build | `node scripts/worktree.mjs build` | Check the production build locally. Next downloads Google Fonts. |
| Stop | `node scripts/worktree.mjs stop` | Stop this checkout's app. Also runs on settle. |
| Archive DB | `node scripts/worktree.mjs archive` | Stop the app, back up the database and remove its running services and data volume. |

Stop Dev before reinstalling dependencies. Setup, Dev startup, Stop and Archive DB
lock only the current checkout. If a command reports that setup or cleanup
is in progress, retry after it finishes. Dev uses a stable port derived
from the checkout path. If busy, use `WORKTREE_PORT=18234 node scripts/worktree.mjs dev`
with a free port. For a disconnected UI without sign-in, append `--offline`.
Keep `spa/node_modules`, `spa/.next-dev`, `spa/.next` and `.worktree/` private
to the checkout.

## Data and credentials

Docker Compose runs only local Supabase Postgres, Auth, PostgREST and Kong.
Docker assigns free loopback ports. The worktree runner supplies local
credentials to Next, rejects Next dotenv files in `spa/` and does not forward
hosted database, Calendar or GPT credentials. Raw npm scripts bypass this.
Never copy production data, link the hosted project or put secrets in Git.

Setup applies pending SQL files from `supabase/migrations/` in order.
The test account and bookings are created only by the worktree runner.
The hosted schema, Supabase CLI configuration and production seed are unchanged.
Use synthetic data only.

## Finish and archive

Run Check and Build, commit changes you want to keep and archive the thread.
Settling stops Dev and keeps the database. T3 has no direct Archive action
hook, so the setup script starts a background process that checks the T3 CLI
every 30 seconds. It waits for an explicit archive and for other active
threads using the same checkout to finish. It writes a PostgreSQL custom
dump, reads it back with `pg_restore`, then removes the worktree's containers,
network and volume. The watcher checks ownership again before removing data.
A failed backup leaves the volume intact and the watcher retries. Other
worktrees stay online.

Dumps live outside the checkout, in the Git common directory under
`booking-local/archives/`. Treat them as private. They include local auth
data and are retained until you delete them. To list them:

```sh
ls "$(git rev-parse --path-format=absolute --git-common-dir)/booking-local/archives"
```

**Archive DB** is also available for immediate cleanup, manual worktrees,
or before deleting a worktree outside T3. If you restart your Mac, rerun
Setup or Dev in T3 to reattach the archive check. Starting again after
cleanup creates a fresh seeded database. No dump is restored automatically.
