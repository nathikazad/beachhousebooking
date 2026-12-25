# Design guide

How CRM screens should look, read and behave, and how the product owner judges
them. For component names, props and tests, use the
[UI component guide](../../spa/src/components/crm/ui/README.md). For motion and
touch technique, use the [animate](../../.agents/skills/animate/SKILL.md) and
[mobile native](../../.agents/skills/mobile-native/SKILL.md) skills.

Designs live in Paper: [mobile journeys](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2)
and the [component library](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa3).

## The feel

"Something very simple, clean, good layout, good typography, almost like
Linear. It should feel rounded." (D 422) Booking's look was explicitly not
wanted here.

- **Light mode.** A dark version was drawn and turned down. (D 598)
- **Few lines.** "I don't like how many lines there are. You should just
  simplify." Use space to separate things. (D 2902)
- **Room to breathe.** "Make it linear-esque where there's good spacing across
  everything." Cramped controls were raised several times. (D 4387, L 738)
- **Consistent.** Uneven padding was read as "it doesn't seem like it's
  mobile-friendly". (L 627)

When unsure, the product owner asks "what would Linear do here?" Linear is the
reference for behavior, Paper for layout, and ordinary iPhone habits for
gestures.

## Principles

The first two explain most of the feedback.

### 1. One obvious next step

An early version of manual entry showed a menu of six sections beside an active
Continue button. "It's just very confusing. At any given time there's only a
single action, or reduce the number of actions, or it's very obvious what the
next step is, right?" (D 1061) It became a guided sequence with one main button
per screen.

Two strong buttons together are a mistake. Hold date and Add function once sat
stacked in the same purple. Now one is primary and the other secondary. (L 738)

### 2. Show everything when someone is reading

The first review screen collapsed each section into a summary. "I can't really
quickly scan all of the fields. It has collapsed everything. It's not easy for
me to review." (D 1004) Review and saved events now show every value in one
scroll.

These two do not conflict. **Guide people while they enter. Show them
everything while they check.**

### 3. Collect less

The usual answer to "should we capture this too?" is no. More than a dozen
fields were built and then removed, mostly with "not necessary". Before adding
one, name the person who will read it and the decision it changes.

Visits are the clearest case. The first form asked who came and which venues
they saw. "All the venues are right next to each other so we don't need to add
that." "A site visit should just be a very basic thing." (D 4276) It is now a
date and a time.

### 4. Ask what job the screen does

Before improving a screen, ask whether it should exist. "This seems like the
wrong workflow and shouldn't happen? What's the intent behind what the goal
is, and what's the right solution?" (D 7042) That question replaced three
screens for matching booking numbers with a button on each function.

### 5. Assume, then allow a change

Pick the likely answer and let people correct it. The creator owns the event.
A new function takes the previous function's date. Logging a visit defaults to
now. The exception is anything that would invent a fact: inquiry source starts
empty, and a missing date stays missing.

### 6. Prompt, never force

The reminder sheet opens after saving and closes with one swipe. An event with
no reminder is allowed.

### 7. Show the exception

Four green "Available" bars once filled half a function card to say nothing was
wrong. "Maybe it just makes sense to only show when something is unavailable."
(L 726) Now a free venue says nothing.

This needs one safeguard: **a check that failed or has not finished must be
visible.** Silence has to mean "free", never "we don't know".

### 8. Good defaults first, more on request

"Good defaults that make sense and they can show more data as a result."
(D 8617) Lost inquiries stay out of the daily list, one tap away.

### 9. Hide what cannot be used

With no date set, "we can just hide that button there". (D 8515) No greyed-out
Hold date. A disabled button is fine when the reason is on the same screen, such
as Add before a task has been typed.

### 10. Same control, same options, same place

"I feel like the user should just be able to update between all the stages in
one bottom sheet. Why make it conditional based off of current stage?" (D 8918)
Creating and editing also use the same sheet. (D 8236)

### 11. Name the action

A single Add visit button silently turned into Schedule visit for a future
date. "I don't understand how the user is supposed to delineate between the
two." (D 4621) Now there are two buttons: Log a visit and Schedule a visit.

### 12. Say it once

Latest updates repeated the newest Progress updates, so it went. Four venue
headings repeated the venue line above them, so they went too. (L 738)

### 13. Let people undo

"If the user checks off a to-do list item, they should be able to uncheck it as
well." (L 1338) Anything a rep adds or ticks can be reversed or deleted.

### 14. Fix the problem for them

A normal phone photo was refused with "Choose one up to 4 MB". The response was
"just figure it out". (L 2153) The app now resizes it. An error should be the
last resort, and should say what to do next.

## Working out a layout

**Phone first.** Design at 390 × 844, then check 320 × 568, a short screen with
the keyboard open, and doubled text. Content is capped at 560 px wide.

**Intake and saved events share a layout.** "The user is familiar with events
both when they're submitting it and also when they're reviewing it later."
(D 3136) Same sections, same order, same rows.

**Make structure visible.** Three functions once "blended together" and looked
like one. They are now numbered cards with borders, guest counts and their own
Edit. (D 3256)

**Keep one form together.** Venues and services were a separate screen only to
shorten the function form. "If there is a reason, let me know. Otherwise we
should just pull that form information." (D 3703) A new screen needs a reason.

**Split when the content differs.** Event details grew too long, so Progress
updates became its own tab, on the right. (D 3995)

**Put a fact on the thing it belongs to.** Messages on the contact, availability
on the function, the rep's photo on the row.

## Choosing a surface

| Use | For |
| --- | --- |
| Full screen | A step in intake, an event, a function editor |
| Bottom sheet | A short choice or form: stage, filters, reminder, visit, hold |
| Bottom sheet with consequences | Confirming something that removes or releases |
| Small message at the top | "Saved", "Deleted", with Undo where possible |
| Dropdown "with some defaults" | A short known list: relationship, inquiry source |
| Multi-select toggles | Filters, venues |
| In place, no form | Free text such as Notes |

**Confirming.** A full page to delete one function felt wrong: "it should just be
a little bottom sheet that confirms and tells them the implications of the
action." (D 3866) The first sheet felt "like an afterthought", so it was given
more space. Name the thing, then say what goes and what stays: "Delete
Sangeet?" and "This will remove Sangeet and its services. Other functions and
contacts won't change."

**Free text.** Tap it and type. It saves when you leave. "It feels weird that
you have to hit edit notes." (L 757) Structured edits still use a sheet with a
save button.

## Visual reference

The live values are the variables in
[`ui.module.css`](../../spa/src/components/crm/ui/ui.module.css). Use those.
Paper has no shared tokens and drifted into several near-identical purples,
greys and reds. The product owner chose the direction. Agents chose the exact
values, so treat them as **Default**.

| Role | Value |
| --- | --- |
| Primary button, + | `--crm-primary` `#545bd4` |
| Links, selected | `--crm-active` `#5057c9` |
| Selected background | `--crm-tint` `#f0f1ff` |
| Text, secondary text | `#202128`, `#606473` |
| Borders, quiet fill | `#dfe1e8`, `#f6f7f9` |
| Danger | `#b33939` on `#fce9eb` |
| Needs checking | `#905812` on `#fffaee`, border `#dda749` |

- **Type.** Inter. Page title 24, section heading 18, fields 16, body 15, captions
  13. Fields never go below 16, or iPhones zoom in.
- **Shape.** Fields 12 px corners, buttons 13, sheets 28.
- **Size.** Side margins 16–20 px. Touch targets at least 44 px, even when the
  icon looks smaller. Controls that looked oversized were sent back more than
  once: the tab bar, the filter icon.
- **Icons.** Thin rounded lines. Solid when active. (D 4141)

**Stage marks.** New is an empty circle, Quote sent a half-filled one,
Pre-confirmed a clock, Confirmed a check and Lost a slash. A hold must never
look like a success, so it is amber, not green.

**People.** Show a rep as a photo. Cartoon avatars were rejected: "we should use
real PFPs, like actual photos." (D 2817) Initials stand in, because no photos
have been supplied yet.

## Touch, hover and focus

- **Hover only on raised buttons and +.** Never on Today, Events, the filter,
  tabs or text links. "I just don't like all of the hover states." (L 627)
- **A tap should respond.** Removing hover also removed press feedback, and the
  product owner asked for it back. (L 940) Some controls still show nothing when
  pressed: Today, Events, Filter, Back, Close, the event tabs and Yes/No/Unsure.
- **A tap never leaves an outline.** "I see this outline randomly, can you make
  sure that never happens in the app?" (L 1360) iPhones treat on-screen typing
  as keyboard use, which is why it looked random. Keep the border on a focused
  text field, and outlines for people using a real keyboard.
- **Swipe left to delete**, always with another way to do it.
- **Double taps are normal on phones.** Never let the second one act on whatever
  appears next.

## Motion

"Tasteful, delightful little animation." Then: "make the animation only play
once, not on every return." (L 842, L 1065)

- Motion is small, quick and never delays reading or tapping.
- The empty-state picture settles in about a second, once per app load.
- Nothing loops. With reduced motion on, the finished picture is simply there.
- The ongoing request is to "persistently improve UI polish (add delight),
  subtle". (D 8407) Better, without being busier.

## Empty, loading and failed

**Empty.** Today and Events have small coastal illustrations: a sun over waves
with a check, and a villa with a palm. These are approved. (D 7287) Inside a
section, keep it quiet. The reminders empty state took five rounds: a tinted
box with a bell was rejected, and a dashed row that was also the button was
confusing. The final version is a faint outlined box, "No reminders yet", with
the Add button below it. (D 8030–8089)

An empty list must not look like loading, an error or a search with no match.

**Loading.** Use the `use-skelly` skeletons. Keep spinners inside buttons and
messages that say what is happening, such as "Checking Booking…". Never replace
rows already on screen while refreshing.

**Failed.** Keep what was typed. Say what happened and what to do. Offer the
narrowest retry: "Your front photo is safe. Retry just the back."

## Words

Use the team's words and keep them short.

| Say | Not | Why |
| --- | --- | --- |
| Event | Lead, inquiry (as a tab name) | Renamed twice. "Event inquiries" lasted under a minute. (D 1061, D 3102) |
| Function | Event, for a single ceremony | An event contains functions |
| Pre-confirmed | Held, tentative | The team already says it |
| Confirmed | Converted | "Converted" is CRM language |
| Reminder | Follow-up, next action, task | Matches the phone app they know |
| Notes | Description, event notes | Asked for by name (L 782) |
| Hold date, Release hold | Prepare a hold, link a booking | Says what happens |
| Not decided | Unknown, TBC | Asked for by name (D 8469) |
| Next, Save, Review | Next: Functions | "I don't like the 'next: whatever'" (D 1267) |

Buttons that remove something name it: "Delete visit", "Release hold". Show
dates and times in India time, and money in rupees with Indian grouping.

These still disagree and should be settled: "New" on rows and "New inquiry" in
menus, "Valet" and "Valet parking".

## Working with the product owner on design

Use [Design a feature](../../.agents/skills/design-feature/SKILL.md) for the method
and [Taste](../../.agents/skills/design-feature/taste.md) to judge the result.

- **Deliver a finished design without approval rounds.** Work out the simplest
  answer, follow its effects and critique it before showing it. (C, 25 December)
- **Work out what it should do before drawing it.** "Once we finalize that, we can
  think about the actual UI." (D 2750)
- **Apply a new pattern everywhere it belongs.** Check how someone gets back
  to the task after they leave it, change their mind or lose the connection.
- **Show every state, and the screen before it.** "I need to see what the prior
  screen is that leads into this." (D 7888)
- **Connect the screens** in one diagram, so it is clear what each button does
  and where Done goes. (D 1361)
- **Use realistic examples.** Three functions, two contacts, a long name. An
  invented paper form was sent back in favour of a real, masked one. (D 857)
- **Update the main design in place.** Don't leave old versions beside it. (D 7505)
- **Build from shared components**, and add new ones to the library. (D 1982)
- **Expect a change of mind on seeing it.** Filter tabs were requested, drawn and
  dropped within minutes. A reaction to a screen outweighs an earlier
  description.
- **A question is not a change request.** "Don't actually modify anything yet.
  Just tell me." (D 1154)
