---
name: design-match
description: Compare a built Blue House CRM screen with its Paper design. Use for a design review, a requested sync after implementation or a visual check before finishing a CRM UI change. Report differences by default.
---

# Match the build to the design

Start with the requested scope. A comparison is read-only. During a build or a
requested fix, change only the side the task covers.

1. Find the relevant [Paper design](../design-feature/paper.md) through the
   feature's product page or issue. Verify any link on the live map. Distinguish
   the target version from a future proposal or a current-app example.
2. Use the [local verification steps](../verify-in-browser/SKILL.md) to open
   the same state in the correct worktree with equivalent synthetic data.
   Start at 390 × 844. Keep the route, viewport and starting state with the evidence.
3. Compare the two screenshots. Check hierarchy, order, wording, the primary
   action, spacing, type and alignment. Follow the controls through waiting,
   failure, recovery and return. A matching still image proves only appearance.
4. Check the build at 320 × 568 for clipping, scrolling and reachable actions
   using the [design guide](../../../docs/product/design.md).
5. Explain each difference before changing anything.

| Finding | How to handle it |
| --- | --- |
| The build drifted from the agreed design | Identify the smallest code fix and verify it when in scope |
| The owner changed the design during implementation | Use that decision. When updating Paper, capture reusable feedback in [taste](../design-feature/taste.md) |
| Paper shows an unbuilt proposal | Identify it separately from regressions |
| The design cannot work as drawn | Explain the constraint and give the simplest workable adjustment |
| Evidence is missing | State what is unchecked and why |

Show paired images with plain names. Say what was verified, what changed and
what remains different. If either side was inaccessible, report a partial check.
Code inspection alone cannot establish a visual match.
