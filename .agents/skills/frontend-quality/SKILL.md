---
name: frontend-quality
description: Review or improve React and TypeScript implementation quality in booking forms, lists, calendars and CRM screens. Focus on effects, render cost, accessible interactions, responsive parity and useful UI tests.
---

# Frontend implementation quality

Apply the relevant [architecture principles](../../../docs/architecture/principles.md) to the requested scope.

Inspect the changed interaction and one neighboring use of the same control.
For a review, report problems with evidence and leave files untouched.
Choose only checks relevant to the change.

| Inspect | Concrete check |
| --- | --- |
| Render and effects | Look for state writes during render, derived state synchronized by effects, missing cleanup, stale closures or a response overwriting a newer query. Pair each subscription with its teardown. |
| Types and identity | Trace the parsed data into props. Check nullable dates, string amounts, unstable keys and casts that hide missing data. Reorder a filtered list and verify the edit remains attached to the right record. |
| Composition | Check whether a shared control preserves native button type, labels, focus, disabled state and error association. Compare [shared controls](../../../spa/src/components/ui/) before duplicating them. |
| Interaction | Try keyboard submission, Escape, focus return, a double tap, a slow response and retry. Keep pending, empty, offline and failed states distinguishable. Check the announced status as well as the visible one. |
| Performance | Identify actual duplicate requests, repeated formatting or expensive render work. Quantify the affected rows or calls where practical. Require evidence for performance claims before prescribing memoization. |
| Tests | Pick an observable outcome that would fail for a plausible mistake. Check that tests cover the interaction or its rule independently of the component's internal state names. |

For touch or overflow, use the relevant checks in [mobile-native](../mobile-native/SKILL.md)
and [break-ui](../break-ui/SKILL.md). For motion, use
[review-animations](../review-animations/SKILL.md). These are reading aids.
Keep the review inside the current agent. Follow
[verify-in-browser](../verify-in-browser/SKILL.md) for authorized browser work.

Explain what the user or next developer would notice, where the cause lives
and the smallest change that would address it. Separate demonstrated problems
from unverified concerns. File length, taste and missing memoization alone
are insufficient evidence.
