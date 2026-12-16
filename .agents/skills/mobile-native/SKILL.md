---
name: mobile-native
description: Design, implement or debug phone-friendly web UI in Beachhouse Booking. Use for responsive forms, booking lists, calendars, bottom navigation, touch targets, keyboards, safe areas and mobile sheets in the Next.js app.
license: MIT
---

# Mobile web UI

Identify the action someone needs to finish with one hand. Keep the information
needed for that decision next to the action. For a payment that usually means
the guest, the amount due and the amount being recorded.

## Follow this app's layout

- Inspect [ProtectedLayout](../../../spa/src/layouts/ProtectedLayout.tsx) and the actual page first. [Logs](../../../spa/src/pages/protected/logs/index.tsx) renders separate phone and desktop views. Keep their data, permissions and behavior aligned.
- Reuse [Tailwind screens and colors](../../../spa/tailwind.config.js) and [shared controls](../../../spa/src/components/ui/). The main layout switches at 1024px. Check the applicable boundaries on both sides. At 768px both `mobile-down` and `tablet-up` can match.
- Keep totals and actions legible. Let names wrap or open into full details. Preserve copyable numbers. [BookingListTable](../../../spa/src/components/BookingListTable.tsx) can scroll horizontally inside its wrapper. The whole page should stay within the viewport.

## Design for fingers and keyboards

- Aim for 44×44 CSS pixel hit areas on important controls. Expand padding around small icons, give them accessible names and separate destructive actions. Provide visible focus and pressed states. Gate hover-only polish with `(hover: hover) and (pointer: fine)`.
- Use readable field text around 16px or larger and an appropriate input mode. Keep labels visible after typing. Preserve pinch zoom, text selection and native scrolling. Avoid global gesture suppression.
- Check bottom navigation, sticky Save and focused fields with the keyboard open. Allow content to scroll above overlays. Use dynamic viewport units for a full-height panel when appropriate and apply safe-area padding once at the edge that owns it.
- Give swipes an equivalent button. Keep vertical scrolling available, allow cancellation and restore focus on dismissal. Preserve unfinished edits when the viewport changes.

Check a narrow phone, a typical phone and the desktop layout. Try a long
guest name, large currency value, validation message and empty results.
When browser verification is requested, use [verify-in-browser](../verify-in-browser/SKILL.md).
Report any untested keyboard or physical-device behavior.

Adapted from [Emil Kowalski's mobile-native](https://github.com/emilkowalski/skills/tree/2f93ed7588b98677c9c7906ff60f9691dc4dd50a/skills/mobile-native) under the [MIT license](../LICENSE-emilkowalski).
