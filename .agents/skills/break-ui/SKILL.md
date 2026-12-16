---
name: break-ui
description: Stress-test a booking or CRM screen with awkward synthetic data, narrow widths, empty results, errors and slow state changes. Use when asked to find layout failures or harden an existing UI.
license: MIT
---

# Stress-test the screen

Start from the real screen and identify which information and actions must
remain usable. Pick cases relevant to that screen. Change one condition at
a time, then combine the two most likely to collide.

| Surface | Try | Verify |
| --- | --- | --- |
| Guest list | A very long name, a single initial, non-Latin text, an unbroken reference and a missing optional phone | Guest identity stays distinguishable. Actions remain reachable. |
| Payments | ₹0, ₹12,34,567.89, a partial payment and a failed save | Signs, decimals and due amounts remain complete. A retry cannot apply the same payment twice. |
| Calendar | Several properties, adjacent stays, a month boundary and a long property label | Dates and property stay aligned. The correct booking opens. |
| Search and filters | No matches, delayed responses arriving out of order, clearing the query and returning from details | The latest query wins. Scroll and selection remain sensible. |
| Mobile form | A multiline validation error near the bottom, enlarged text and an open keyboard | Field, error and recovery action can all be reached. |

Use synthetic local fixtures or a reversible component test. A display-only
stress case can use a stub when the real form would reject the value. Label
that limitation. Keep test switches and synthetic records out of shipped UI.

Start near 320px and 390px, then check the relevant [breakpoints](../../../spa/tailwind.config.js)
and desktop. Distinguish a scrollable table from accidental page overflow.
Trace width problems to the flex or grid child that refuses to shrink. Keep
critical values readable instead of clipping the page or shrinking all text.

Report the smallest reproducing input, route, width and visible consequence.
When fixes are requested, repeat the failing case and a normal case. For a
browser run follow [verify-in-browser](../verify-in-browser/SKILL.md).

Adapted from [Emil Kowalski's break-ui](https://github.com/emilkowalski/skills/tree/2f93ed7588b98677c9c7906ff60f9691dc4dd50a/skills/break-ui) under the [MIT license](../LICENSE-emilkowalski).
