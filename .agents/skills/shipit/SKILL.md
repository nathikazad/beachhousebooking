---
name: shipit
description: Take a reviewed branch to production. Use only when the user explicitly asks to ship or deploy.
---

# Ship it

Production deploys automatically from `main`. Shipping means: make the
database ready, then fast-forward `main`. Never force-push.

1. **Confirm the ask.** The user must ask to ship, in their own words. If
   another thread hands work off, read that thread to confirm the user asked.
2. **Check the branch.** It must build on `origin/main` (fast-forward only).
   Compare code with `git diff`, not commit counts. Local-only files must not
   be in the diff.
3. **Wait for the preview.** Vercel builds every pushed branch. Ship only the
   exact commit whose preview is Ready.
4. **Database (only if `supabase/migrations` changed).**
   - If a migration drops or deletes data, count the affected production rows
     and get the user's OK when any exist.
   - Back up with [backup-production-database](../backup-production-database/SKILL.md).
   - Rehearse on a PostgreSQL 15 copy of that backup.
   - Dry run, then apply. Migrations go before code, and must keep the live
     code working.
5. **Ship.** Note the current production deployment URL (the rollback target),
   then push the commit to `main` and wait for the production build.
6. **If something breaks,** point the live URL back at the noted deployment
   straight away, then investigate.
7. **Report** what shipped, what you checked and anything you couldn't check.

Production details are in [reference.md](reference.md).
