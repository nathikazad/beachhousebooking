# Taste

What the product owner's feedback taught us, from the CRM design work in
December 2026. Most corrections took something away. The
[design guide](../../../docs/product/design.md) has the resulting rules and
measurements. This page is for judging a design before they see it.

## What they keep asking

- "What's the intent behind what the goal is, and what's the right solution?"
- "What the simplest UX is from first principles."
- "What's the simplest thing we can do right now?"
- "Design something stupidly simple."
- "What would Linear do here?"
- "Are there any other states that we need to think about and other product implications?"

Ask these yourself, and answer them in the design.

## Learn from these

| First design | What they wanted | The lesson |
| --- | --- | --- |
| Three screens to match a booking number to an event | A Hold date button on each function | Solve the problem behind the request. The best flow may be no flow |
| A follow-up form: who, what happens next, when, reason | A task and a time, like iPhone Reminders | Borrow a pattern people already know |
| Shortcut chips for common reminder dates | Task, date and time, Add | A shortcut is still one more thing to read |
| A stage menu whose options depended on the current stage | Every stage in one sheet, always the same | Consistent beats clever |
| Four green "Available" rows on each function | Nothing, unless a venue is unavailable | Show the exception. Still show a failed check |
| One Add visit button that became Schedule for a future date | Two buttons: Log a visit, Schedule a visit | Never make people guess what a control will do |
| A menu of six sections beside an active Continue button | One guided step at a time | One obvious next step |
| A review screen with collapsed sections | Every value in one scroll | Checking means seeing everything |
| Venues and services on their own screen | The same fields inside the function form | Don't split one job across screens |
| A full page to confirm a delete | A small, roomy sheet that says what goes and what stays | Match the size of the screen to the decision |
| An Edit notes button, then Save | Tap, type, leave. It saves itself | Remove the extra mode |
| Latest updates above Progress updates | Progress updates only | Say it once |
| Visits that asked who came and which venues they saw | A date and a time | Ask only for what someone will use |
| Asking for an event owner | The person creating it | Never ask what the app knows |
| "Choose a photo up to 4 MB" | The app shrinks the photo | Fix the problem instead of reporting it |
| Function 2 starting with no date | Function 1's date, ready to change | Use what they just told you |
| A long row of filters | A few that matter, behind one small icon | Choose for people. Don't offer everything |
| 44 extra screens for a complete product | Almost all deleted | Check states and consequences without inventing more features |

## Applying the feedback

These are ways to test a design, separate from the owner's examples above.

- Try removing the most prominent action. If the rep would always choose it,
  can the next step already be ready? When photographing a form, the rep can
  turn it over while the front uploads. Sending it to be read is a separate
  decision. See the [scan proposal](../../../docs/product/capturing-an-inquiry.md#front-and-back-photos).
- Hide the captions. Ask someone to fix the first of two entries, cancel and
  go back. If they have to discover a hidden selection or guess whether their
  work survives, make the action and its consequence visible where they need it.
- Remove a prompt and test a failure. If silence could now mean either success
  or failure, put the status beside the affected item.

## Check every design

**Is it the right thing?**
- Does it solve the problem, or only the request?
- Which question, field or screen could disappear?
- Is there anything here that nobody asked for?

**Is it obvious?**
- Can someone who avoids software use it without being told how?
- Is there one clear next step on each screen, and one strong button?
- Does each button say what will happen?
- Is each fact shown once, in the place people would look for it?

**Is it complete?**
- Can you see how someone gets here, and where every button leads?
- Can you tell apart "Not decided", nothing yet, still working and failed?
- Can the rep carry on with independent work and recover just the part that failed?
- Can they undo, edit or delete whatever they added?
- Do create and edit match? Does every other screen agree with the change?

**Does it look finished?**
- Is there room to breathe? Dense is a common complaint.
- Are there lines, boxes, icons or helper text that space could replace?
- Do padding, alignment and control sizes match the screens around it?
- Do the empty state, sheet and delete confirmation look designed, or like
  an afterthought?
- Beside the neighbouring screens, does it look like one product?

## Don't overcorrect

- Simple still needs feedback. Removing hover also removed the response to a tap,
  and they asked for it back.
- Silence must mean "fine". It must never mean "we don't know".
- When a rep is checking details, show them all.
- Small, tasteful delight is welcome. It plays once.
