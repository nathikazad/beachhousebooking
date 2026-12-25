# Beachhouse Booking

A Next.js and TypeScript app for property bookings, availability, payments
and reporting. Each T3 worktree has its own app port, dependencies, build
output and local Supabase database. You can run several features side by side.

## Start a feature in T3 Code

1. Create a **Worktree** thread. Keep **Start from origin** on for the latest
   `origin/main`. For unpublished dependencies, turn it off and select the
   local branch with those commits.
2. Wait for **Setup**, then click **Dev** and open the printed `/login` URL.
3. Sign in with the local test phone **`9000000001`** and password **`SunnyCove-47!`**.

Expect four sample bookings. Inquiry and Quotation leave dates available.
Preconfirmed and Confirmed reserve them. To verify isolation, edit a booking
in one worktree and refresh the list in another. Only the first should change.

**First time on a machine?** Install Node.js 24, npm and Docker with Compose.
Setup starts Docker Desktop on macOS. On Linux, start Docker first. Import
[t3.json](t3.json) under **Project settings → Actions** and default to **Worktree**.
Automatic cleanup needs the T3 CLI at `~/.t3/bin/t3` or `T3CODE_CLI_PATH`.
If the scripts are unpublished, start from local `main` with **Start from origin** off.

## Commands

Run from the repository root. Outside T3, start with **Setup** followed by **Dev**.

| T3 action | Command | Purpose |
| --- | --- | --- |
| Setup | `node scripts/worktree.mjs setup` | Install, migrate and seed, then leave the database ready and idle. |
| Dev | `node scripts/worktree.mjs dev` | Check installed packages, start this database, apply pending migrations and run Next.js. |
| WhatsApp demo | `node scripts/worktree.mjs dev --whatsapp` | Add two synthetic local weddings and preview [read-only history](spa/src/components/crm/README.md#read-only-whatsapp-demo). |
| Local PWA | `node scripts/worktree.mjs dev --pwa` | Build and serve on loopback with this checkout’s synthetic database. See [CRM verification](spa/src/components/crm/README.md). |
| Check | `node scripts/worktree.mjs check` | Run lifecycle tests, Vitest, TypeScript and lint. |
| Build | `node scripts/worktree.mjs build` | Build locally. Google Fonts needs internet access. |
| Stop | `node scripts/worktree.mjs stop` | Stop the app and release its containers and network. Keep the database. |
| Archive DB | `node scripts/worktree.mjs archive` | Back up and remove this local database immediately. |

Stop Dev before reinstalling. A successful Setup prints **ready and idle**.
Expect no running containers until Dev. It reuses the same volume, credentials
and edits, and discovers fresh loopback ports. Deleted samples stay deleted.
Save drafts before stopping Dev and reload open tabs after restarting it.
Run **Check** and **Build** before merging except for
[eligible CRM UI fixes](#crm-ui-regression-checks).

## Project skills

Claude Code and OpenAI Codex share the same project skills. In a new T3
thread, describe the task or invoke a skill directly.

| Claude Code | Codex |
| --- | --- |
| `/mobile-native` | `$mobile-native` |
| `/animate` | `$animate` |
| `/verify-in-browser` | `$verify-in-browser` |
| `/design-feature` | `$design-feature` |
| `/design-match` | `$design-match` |
| `/harden` | `$harden` |

- [Design a feature](.agents/skills/design-feature/SKILL.md) finds the simplest answer, draws it in Paper and checks it against past feedback. [Match a design](.agents/skills/design-match/SKILL.md) compares the built screen with Paper.
- [Developer workflow](.agents/skills/developer-workflow/SKILL.md) covers setup and isolation. [Verify in browser](.agents/skills/verify-in-browser/SKILL.md) checks a signed-in journey.
- [Mobile native](.agents/skills/mobile-native/SKILL.md) handles touch and phone layouts. [Break UI](.agents/skills/break-ui/SKILL.md) tests difficult data and narrow screens.
- [Animate](.agents/skills/animate/SKILL.md) adds subtle feedback. [Review animations](.agents/skills/review-animations/SKILL.md) checks interruptions and reduced motion.

Add or edit skills once in [`.agents/skills/`](.agents/skills/). Git tracks
`.claude/skills` as a relative symlink to that directory so each worktree
uses its own branch's skills. Keep symlinks enabled when checking out the repo.

## Design and review

Use the [architecture principles](docs/architecture/principles.md) when building
features. [Domain modeling](.agents/skills/domain-modeling/SKILL.md) covers booking
rules and ownership. [Frontend architecture](.agents/skills/frontend-architecture/SKILL.md)
covers how screens share state. [Frontend quality](.agents/skills/frontend-quality/SKILL.md)
covers React behavior, accessibility and tests.

In T3, [Harden](.agents/skills/harden/SKILL.md) reports findings without making
edits. Light uses Astra 6.3 High. Other tiers also use Opus 5.5 High. Ask separately for fixes.

| Request | Reviewers | Coverage |
| --- | --- | --- |
| `harden plan` | 0 | Preview scope, goals and assignments |
| `harden light` | 1 | Local UI behavior, accessibility and regression coverage |
| `harden` | 2 | Behavior, workflow and data, implementation quality, end-to-end coverage |
| `harden deep` | 6 or 8 | High-risk changes, including permissions and data integrity |

For example, “Harden this branch against the requirement that retrying a
payment never changes the balance twice.” Use deep for changes that cross
access boundaries or depend on several systems agreeing.

## CRM UI regression checks

For conductor-led CRM fixes and features, classify the likely harm before
planning and confirm against the actual diff before review. Linear priority
and file count do not determine reviewer count.

- **Light (1)** for reversible layout, copy, focus, navigation, display and
  validation feedback. Local route or state changes are fine if they cannot
  alter writes, discard drafts, expose data or bypass a business rule.
- **Standard (2)** by default for most bugs, small features, minor logic changes, validation, uploads, history reads, draft protection,
  shared behavior or availability guidance without reservation mutations.
- **Deep (6 or 8)** for large features, architectural changes, authentication, permissions, migrations, financial or
  reservation writes, destructive operations or credible irreversible loss.
  Use six for bounded changes and eight for broad cross-system risks.

For Light and Standard the owner plans directly. Require a specific reason
for Deep and keep independent Astra and Fable planning and full pre-merge
checks for Deep. Reassess the whole diff before review. Every change needs
at least one independent review. Batch full checks for Light and Standard.

1. The issue owner reproduces the bug, adds or updates a focused regression
   test and runs the affected tests. Verify the fix and a neighboring flow
   in the mobile browser on the latest combined code. Record the result and
   all assigned reports in Linear. Only the full suite moves to the batch.
2. The conductor tracks Light and Standard merges since the last green release commit.
   Assign one regression owner after **three combined Light or Standard merges or 30 minutes
   from the first untested merge**, whichever comes first. Check any
   outstanding changes at handoff and before promotion. Skip unchanged
   commits. Keep one run in flight and count it toward the two heavy jobs.
3. The regression owner pins the latest SHA to be shipped in a clean
   isolated worktree. After Setup, run `node scripts/worktree.mjs check`,
   `node scripts/crm-db.mjs test`, `node scripts/worktree.mjs build` and the
   [local PWA and Booking smoke checks](spa/src/components/crm/README.md#reproduce-locally).
   Report the exact SHA and results. Later merges count toward the next batch.
4. On failure, pause unrelated merges, assign the failure to its owner
   and rerun the suite on the corrected release. Keep discovery running.
   Never report an untested head as green. If no regression owner is available,
   keep full pre-merge checks.

## Finish a thread

**Settle**, **Stop** and exiting Dev release this checkout's Docker network
and containers. Your data stays on its private volume. If two T3 threads
share a checkout, stop Dev from the thread that started it. If that thread
is gone, first confirm nobody is using Dev, then run `node scripts/worktree.mjs stop`
in a terminal in that checkout.

**Archive** or delete the last thread using a worktree to clean up.
A watcher checks T3 every 30 seconds.
After two checks find no active thread, it stops the app, runs Postgres without
a network, verifies a backup and checks again before removing the volume.
Failed backups leave the volume intact for a retry.

Use **Archive DB** before deleting a worktree outside T3. After cleanup,
Dev starts with fresh samples. Backups include local sign-in data. Keep them
private and delete them when no longer needed.

```sh
ls "$(git rev-parse --path-format=absolute --git-common-dir)/booking-local/archives"
```

## Troubleshooting

- **Missing or outdated packages after switching branches** — Stop this checkout's
  Dev if it's running. Run **Setup** (`node scripts/worktree.mjs setup`), then
  retry Dev with the same flags. Setup reinstalls packages and keeps your local
  data. If `sharp` still fails to load, check that you're using Node.js 24 and
  that npm can install the optional binaries for your platform.
- **Port busy** — Pick a free port with `WORKTREE_PORT=18234 node scripts/worktree.mjs dev`.
- **Docker has no free network range** — Startup retries once. If it still
  fails, run **Stop** in an idle checkout you own, even if its containers
  have exited. Older branches need the updated runner merged into that
  checkout first. Retry the failed action here. If all checkouts are active,
  wait for one to finish. Avoid Docker prune and pool changes.
- **Docker unavailable during Stop** — Start Docker and run **Stop** again
  to release the network. Stop never starts Docker.
- **Missing data volume** — Check the local Docker context and restart the
  original Docker engine. If the volume was lost, recover from a verified
  backup. Keep the registration and credentials until recovery is complete.
- **Setup or cleanup in progress** — Retry after the running action finishes.
- **After reboot** — The next project action with the updated runner resumes cleanup
  for all registered worktrees. Run **Check** to resume it immediately.
- **UI only** — Use `node scripts/worktree.mjs dev --offline` after installation. Sign-in is disabled.

## Code map

- [Pages](spa/src/pages/), [API routes](spa/src/pages/api/) and [booking logic](spa/src/utils/lib/)
- [Database notes](supabase/README.md), [migrations](supabase/migrations/) and [SQL tests](supabase/tests/database/)
- [Worktree runner](scripts/worktree.mjs), [Docker services](scripts/local-db/) and [seed data](spa/scripts/seed-worktree.ts)

**Use synthetic data only.** The runner generates local credentials and rejects
Next.js environment files in `spa/`. Raw npm commands bypass these safeguards.
Keep production data and secrets out of worktrees.
