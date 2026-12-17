---
name: developer-workflow
description: Set up, run, check or troubleshoot a Beachhouse Booking worktree, or change the T3 actions, local database, worktree runner or cleanup watcher. Use for development tooling and parallel feature threads.
---

# Work in one checkout

Identify the current checkout with `git rev-parse --show-toplevel` and inspect
`git status -sb`. Keep edits and processes in that checkout. Use the
[project guide](../../../README.md) for prerequisites and commands.

## Start and verify

- Independent T3 features start from the latest `origin/main`. Use the committed local parent for dependent work. Respect a requested base.
- T3 runs Setup on creation. Let it finish. Run `node scripts/worktree.mjs setup` from the root for a manual install or a lockfile change, after stopping this checkout's Dev. It runs npm ci in `spa/`, migrates local Postgres and seeds a new database once. A successful Setup leaves no running containers. Dev starts services from the retained volume.
- Reuse the current checkout's Dev server or run `node scripts/worktree.mjs dev`. Use its printed URL. If the port is occupied, choose a free `WORKTREE_PORT` for this process. Leave the existing listener alone.
- Use synthetic data. The runner supplies local credentials. Keep hosted secrets and dotenv files out of the worktree. Never point development at production, share a Docker volume or symlink dependencies or build output across checkouts.
- For code changes run `node scripts/worktree.mjs check` and the relevant focused tests. Run `node scripts/worktree.mjs build` before merging. Check covers lifecycle tests, Vitest, types and lint. Database assertions in [supabase/tests/database](../../../supabase/tests/database/) require a separate run against the isolated local database.
- For Light and Standard changes under a CRM QA conductor, follow the [batched regression workflow](../../../README.md#crm-ui-regression-checks) instead. Each owner still tests the issue in the browser and runs focused tests before merging.

## Changes to setup or cleanup

Keep [T3 actions](../../../t3.json) thin. Put behavior in the [runner](../../../scripts/worktree.mjs),
[database helper](../../../scripts/worktree-db.mjs) or [watcher](../../../scripts/worktree-archive.mjs).
Check both clean creation and repeat use with existing local data. For lifecycle
changes test failure recovery and two independent checkouts when available.
Use [lifecycle tests](../../../scripts/worktree.test.mjs) and the [fake Docker CLI](../../../scripts/worktree-db.test.mjs) for simulated failures.

Stop only a server you started for a temporary check. Stop and Settle release
this checkout's containers and network while retaining data. If Docker runs
out of subnets, follow [Troubleshooting](../../../README.md#troubleshooting).
Archive DB removes that checkout's stack after backup verification. Reserve it
for requested cleanup or disposable fixtures you own. Never archive another
thread to test the watcher. After reboot any project action resumes monitoring.
Report the checkout, checks run, remaining limitations and any server left running.
