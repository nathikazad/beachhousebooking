---
name: animate
description: Add or refine restrained motion in the booking web app. Use for transitions, presses, menus, dialogs, bottom sheets, loading and save feedback. Decide when frequent interactions should stay instant.
license: MIT
---

# Motion for a working dashboard

Name the cue the user needs. Motion can show where a panel came from, which
control reacted or whether a task finished. If the cue is already clear, keep
the interaction instant. Protect reading speed during repeated daily tasks.

| Interaction | Starting point |
| --- | --- |
| Typing, filtering, calendar paging, changing totals | Update immediately. Keep rows still and preserve scroll. |
| Pressing a control | Show a pressed color immediately. If useful, ease back over 100–140ms. |
| Opening a menu | Fade and scale from about 0.98 at its trigger over 140–180ms with ease-out. |
| Showing a bottom sheet | Enter from the edge over roughly 200–240ms. Fade the backdrop in parallel. Let dismissal reverse smoothly. |
| Saving a booking | Keep button width stable and indicate pending immediately. Announce success only after persistence. |

Treat timings as adjustable starting points. Match adjacent controls and
shorten or remove motion when it slows down the next action.

## Implement

1. Inspect the existing component first. [BaseModal](../../../spa/src/components/ui/BaseModal.tsx) uses RSuite and the [accordion](../../../spa/src/components/ui/accordion.tsx) uses Radix. Check built-in transitions before adding another transform.
2. Prefer scoped CSS or existing Tailwind utilities. Transition explicit properties, usually opacity and transform. Avoid blanket transitions, animating layout on every frame, staggered booking rows and decorative loops. Add a dependency only for a demonstrated interaction need.
3. Keep state, focus, validation and submission independent of animation completion. Rapid reversal should continue from the current position. A closing layer must not trap clicks or regain focus after reopening.
4. Provide the usable final state by default. Apply displacement and scale under `prefers-reduced-motion: no-preference` or Tailwind's `motion-safe:`. In reduced motion retain a clear label, color, icon or other nonmoving cue.

Check fast open–close–open, keyboard access and a delayed response. For an
independent motion audit use [review-animations](../review-animations/SKILL.md).

Adapted from [Emil Kowalski's animate](https://github.com/emilkowalski/skills/tree/2f93ed7588b98677c9c7906ff60f9691dc4dd50a/skills/animate) under the [MIT license](../LICENSE-emilkowalski).
