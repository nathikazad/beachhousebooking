---
name: review-animations
description: Review existing UI motion or a branch diff for distracting transitions, interaction delays, interruption bugs, accessibility and performance. Use for a motion audit or pre-merge animation review.
license: MIT
---

# Review motion

Start with the requested component or the current branch diff including
uncommitted work. Trace the visible element through its parent, shared
styles and library defaults. Review only unless fixes were requested.

## Check the experience

- **Purpose** — Identify the cue each effect communicates. Flag movement that makes users chase a row, reread an amount or wait to search again.
- **Continuity** — Follow opening, closing and reversal. Look for unexpected origin, delayed response, overshoot, competing transforms and identical enter and exit delays that slow repeated use.
- **Interruption** — Try opening, closing and reopening quickly. Change filters during loading. Dismiss with Escape. Check for a stale overlay, duplicate submission, unexpected focus or a late callback overwriting newer state.
- **Accessibility** — Check reduced motion, keyboard focus and touch without hover. Information and controls must survive when animation is disabled. Ensure hidden layers stop intercepting taps.
- **Performance** — Inspect property lists, repeated layout reads, paint-heavy effects and list remounts. Use a trace or recording before claiming dropped frames. Inspect both phone and desktop variants when they differ.

For requested browser work use [verify-in-browser](../verify-in-browser/SKILL.md).
State whether evidence came from code, an interaction or a recording. A still
image alone cannot establish timing or smoothness.

Lead with the most consequential finding. Include the location, trigger,
observed effect, smallest useful change and how to verify it. Distinguish a
blocked user action from a taste preference. If nothing is wrong, say which
cases passed and which remain untested. For implementation see
[animate](../animate/SKILL.md).

Adapted from [Emil Kowalski's review-animations](https://github.com/emilkowalski/skills/tree/2f93ed7588b98677c9c7906ff60f9691dc4dd50a/skills/review-animations) under the [MIT license](../LICENSE-emilkowalski).
