# Beachhouse Booking

## Parallel work in T3 Code

Use Node 24 and npm on macOS or Linux. Run commands from the repository root.
Each feature gets a **new Worktree** thread with its own branch.

1. Start a new feature thread in the Beachhouse Booking project. Leave the
   default branch and **Start from origin** enabled. T3 fetches the latest
   `origin/main` when creating the worktree. Existing worktrees stay on
   their own branches.
2. Wait for **Setup**, then run **Dev** and open the printed login URL.
   Repeat in another thread to run a second copy.
3. Only change the base for dependent work. Commit the prerequisites, then
   select the local parent branch and turn off **Start from origin**.
   Uncommitted files in another checkout do not come along.

On another machine, choose **Worktree** as the project default, enable
**Start from origin** and import missing actions from **Project settings →
Actions → Import from t3.json**. The commands below also work in a terminal.

| T3 action | Terminal equivalent | What it does |
| --- | --- | --- |
| Setup | `node scripts/worktree.mjs setup` | Runs `npm ci` in `spa/` on creation. Stop Dev before reinstalling after lockfile changes. |
| Dev | `node scripts/worktree.mjs dev` | Starts Next on loopback in the foreground. |
| Check | `node scripts/worktree.mjs check` | Runs Vitest, TypeScript and Next lint. A failure in any step fails Check. |
| Build | `node scripts/worktree.mjs build` | Checks the production build locally. Next downloads Google Fonts. |
| Stop | `node scripts/worktree.mjs stop` | Stops only this checkout's Dev process. Also runs on settle. |

Dev uses a stable port derived from the checkout path and sets
`NEXT_PUBLIC_API_URL` to the same origin. If busy, choose a free port with
`WORKTREE_PORT=18234 node scripts/worktree.mjs dev`. Use the same override
for db-config. Keep `spa/node_modules`, `spa/.next-dev` (Dev), `spa/.next`
(Build) and `.worktree/` private to this checkout. Never symlink them across
threads. If a crash leaves `.worktree/dev.sock`, confirm this checkout's
server is gone before removing that stale socket.

## Data and credentials

Dev starts disconnected. The login page renders, but sign-in and booking
data need a local stack. The wrapper rejects Next dotenv files in `spa/`
and strips inherited app credentials. Don't copy a production env file,
link to the hosted project, restore production data or run audit/backfill
scripts. The ordinary npm commands bypass these safeguards. Calendar and
GPT credentials are intentionally absent.

For database work, install the Supabase CLI and start Docker. From **this
worktree only**, run the following commands. Skip these for UI and unit tests.

```sh
node scripts/worktree.mjs db-config
supabase --workdir .worktree start
node scripts/worktree.mjs dev --db
```

The generated config gives this checkout a distinct Docker project ID,
service ports and auth redirect URL. It uses the checked-in migrations,
empty seed and SQL tests. If the printed ports conflict, stop here and use
a different checkout. Never run the fixed-port root stack in parallel.
Dev reads the local anon key, JWT secret and loopback URLs from CLI status
in memory. Keep CLI output private. Create only synthetic test users and
bookings. The app needs a phone/password user for sign-in. To run the SQL
tests against this stack, use `supabase --workdir .worktree test db --local`.

## Finish a thread

Run Check and Build. Commit the changes you want to keep. Run Stop or
press Ctrl-C in Dev. If you started Supabase, also run
`supabase --workdir .worktree stop` before removing the checkout. This
keeps local data for reuse. Check `git status`, then settle the thread and
use T3's worktree cleanup when the branch is safe to remove.
