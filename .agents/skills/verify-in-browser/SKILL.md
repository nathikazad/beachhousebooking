---
name: verify-in-browser
description: Verify a requested Beachhouse Booking user journey in a browser, including signed-in booking, calendar, payment and CRM screens. Use for browser checks, responsive QA and reproducing visible bugs on the local app.
---

# Verify the running worktree

## Establish the target

1. Start from the repo root. Match the current checkout to its Dev output and `.worktree/dev.sock`. Use the exact loopback origin Dev printed, including any port override. An open port alone does not establish ownership.
2. If needed, follow [developer-workflow](../developer-workflow/SKILL.md) to start Dev. A successful response from `/login` confirms reachability only. Offline mode cannot verify sign-in.
3. Honor the requested browser and host rules. In T3, for requested browser work, start with `preview_status`, reuse the matching tab or use `preview_open`. Inspect current page state before interacting. Prefer visible labels and roles. Avoid fixed debugging ports and shared browser profiles.

## Prove the behavior

Use the [local test account](../../../README.md#start-a-feature-in-t3-code)
only on the verified local login page. Reuse a signed-in local session.
After login expect `/protected/logs`. Both desktop and phone layouts can be
mounted, so target the visible controls. Never expose session tokens or
include real guest information in evidence.

Choose a short path that proves the requested result.

- **Search or filters** — Find a known sample, filter it out, clear the filter and verify its return. Check the empty state.
- **Edit or payment** — Use a disposable local booking for writes. Record the starting values, save once, reload and compare the persisted values and balance. Cancel an edit and verify it did not persist.
- **Availability** — For the same property and dates compare an Inquiry with a Confirmed stay. Check the calendar and conflict feedback. Preserve existing user edits.

The four samples describe a fresh seed. If someone changed them, inspect the
current data and adapt. Never reset a database just to recover fixtures.

For layout work include a phone and desktop width. For motion, try a quick
reversal and reduced motion. Record the route, viewport, action, expected and
observed outcome. Distinguish a simulated viewport from physical-device checks.
To compare a CRM screen with its Paper design, use
[design-match](../design-match/SKILL.md).
If browser access is unavailable, report exactly what remains unverified.

Clean up only your temporary records, tabs and processes under the host's rules.
Keep pre-existing sessions and services running.
