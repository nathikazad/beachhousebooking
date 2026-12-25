---
name: design-feature
description: Design or simplify a Blue House CRM feature in Paper. Use for a new flow, a confusing screen, a requested redesign or feedback to apply across the product. Work from the rep’s job and the owner’s past feedback through a checked, connected design without approval rounds.
---

# Design a feature

Own the design through the final check. A question, critique or comparison alone
calls for an answer. For a design request, make the routine decisions yourself.
Read [taste](taste.md) before choosing a solution.

## 1. Find the problem

- Picture one person in the middle of real work. Use [the team](../../../docs/product/team.md)
  and [the customer's journey](../../../docs/product/customer-journey.md). What
  are they holding, who is waiting and what must be true when they finish?
- Follow today's path in the code and the live [Paper file](paper.md). Read the
  relevant [product notes](../../../docs/product/README.md) and Paper comments.
  Distinguish what shipped, what was only drawn and what the owner ruled out.
- Identify the first point where the rep has to stop, guess or repeat work.
  Explain the job in one sentence without naming a proposed control.

## 2. Choose the smallest answer

What does the rep know that the app cannot infer? Count the decisions they have
to make. Try these in order and take the first that works.

1. Use information already given or a safe default.
2. Remove, rename or rearrange something on the existing screen.
3. Add one control to the place they already use.
4. Open a short sheet for a choice.
5. Give the job its own screen if it needs sustained attention.

Challenge every field, line and action. Try the familiar iPhone or Linear pattern.
Let the person keep working while independent tasks finish. Keep deliberate
actions for consequential choices. If an explanation is doing the work of the
interface, simplify the flow again.

## 3. Follow the consequences

Trace one realistic example forward and back. Identify which facts change,
who owns them and when they take effect. Check only the places the facts reach.

- Entry by hand and scan, review, save, edit, cancel and existing records.
- Event details, Progress updates, Today, reminders, Events, search and filters.
- Stages, quotes, holds and reopening. Check [Booking and CRM](../../../docs/product/booking-and-crm.md)
  for any reservation effect. Keep Booking's rules intact.
- Related controls or explanations the change makes redundant.

For example, an undecided date also affects which filters find the event,
whether a hold is possible and when a reminder can fire.

## 4. Draw the journey

Use the [design guide](../../../docs/product/design.md) and [Paper instructions](paper.md).
Try the change away from the main map. Start one screen before the decision
and finish where the person lands. Reuse shared components for create and edit.

Use plausible, consistent examples with made-up people. Include the important
variations, such as a long name, three functions or a second contact. Show each
distinct outcome, including empty, waiting, failure, recovery and return.
Use variants for repeated cases so the main path stays easy to follow.

## 5. Critique it until it works

Look at phone-size screenshots without the captions. Run the
[taste checks](taste.md#check-every-design). Try a quick second tap, a slow
response, a mistake, Back and resuming the task. Check what still exists and
whether the rep can see it. Fix the cause and repeat the affected steps.

For a new flow, give one fresh agent just the job and relevant screenshots.
Ask what they would tap, what they expect to keep and where they hesitate.
Weigh the feedback yourself. A screenshot walkthrough is a design check.
Only staff testing can establish how well this works for the team.

## 6. Finish and show the work

Update the [current map](paper.md#replacing-screens), affected examples and
library. Record the behavior on the feature's product page. Mark your choices
as **Default** and distinguish a proposal from a shipped change.

Show the final screens in order with plain names and direct Paper links. Say
what got simpler, what you removed, what else changed and which assumptions
matter. Keep code, stored data and issue trackers untouched unless asked.
For a requested issue, use [handoff.md](handoff.md).

If evidence leaves two materially different product goals, ask about the
unresolved choice. Otherwise choose and continue. For a connection problem,
try [Paper recovery](paper.md#connect) before asking for help.

## Learn from feedback

When the owner corrects a design, identify the reason and find the same problem
elsewhere. Fix the affected screens together. Record product-specific decisions
in the product guide. If a lesson will change future choices, sharpen or replace
the relevant example in [taste.md](taste.md). Keep guesses, reviewer observations
and one-off fixes separate from the owner's preferences.
