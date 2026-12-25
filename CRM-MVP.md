# Blue House CRM · Mobile MVP

**Product brief · 17 December 2026**

[Mobile journeys](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2) · [Paper component library](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa3) · [BH backlog](https://linear.app/renegades/project/blue-house-crm-mobile-mvp-cf95fc60c75a)

This is the short version. The [product guide](docs/product/README.md) covers [the team](docs/product/team.md), [the customer’s journey](docs/product/customer-journey.md), [design](docs/product/design.md), each feature in detail and [open questions](docs/product/open-questions.md).

Help the sales team win more events by remembering **who to contact, when to follow up and what was promised**. A wedding has one record, even when several family members are involved and each function has different requirements.

Tejas, Yasmin and Indhu capture inquiries and follow up. Rafica reviews open events with the team. Customers continue talking to staff on WhatsApp and by phone. The CRM replaces the shared paper binder.

## Shared CRM rules

- All approved CRM staff can view and edit all events. Ownership assigns responsibility. Record who changed what and when.
- Every saved contact needs a valid phone number. Different people can share a number. Confirm identity before reusing a person across events and keep roles specific to each event.
- Each open event has one owner and can have any number of reminders, including none. The rep who adds a reminder is responsible for it.
- One inquiry can have multiple verified Booking records. Track the functions each covers. Preserve follow-ups for unresolved functions when only part of the event is booked.

## What the team sees

| Entry point | Job |
| --- | --- |
| **Today** | Work through overdue items first, then today’s follow-ups and site visits. See the customer, the promise and the time. Open the event for context. |
| **Center +** | Start from either tab. Choose **Scan a paper form** or **Enter details** for a call, WhatsApp conversation or walk-in. |
| **Events** | Browse by event month, soonest first. Search by name or phone. Open an event to read and update it. |

## 1. Capture an inquiry

**Scan a paper form.** Photograph or select both sides, check the images and retake either page. Read handwriting and ticked boxes into a draft. Show the full form with uncertain values flagged and both originals available for comparison. If reading fails, retry or continue manually with the photos. Save only after staff review.

**Enter details.** Start with the primary contact, add functions, record the budget and quote, then review. Choose one clear next action per step. The review shows expanded sections in the same order as the saved record. The rep who creates the event owns it. Edit opens that section. Done saves the change and returns to review. Back discards unsaved edits.

| Section | What to capture |
| --- | --- |
| People | One primary contact and any number of additional contacts. Capture a name and valid mobile for each, their relationship, and the bride’s name if different. |
| Inquiry | Date received, inquiry source. |
| Functions | Name, date, start and end time, guests, venues and services for each function. A date is exact, month only or not decided. Times need an exact date. A new function starts with the previous function’s date. Leave unanswered details unknown. |
| Services | Choose venues, DJ, kitchen, valet, beach setup and overnight stay for each function. Overnight stay takes Yes, No, Unsure or no answer. Save in the same form. |
| Budget and quote | Keep the customer budget separate. Leave the quote blank or enter one amount for the entire event. Check GST, inclusions and the refundable deposit. Add a staff note if needed. Add event notes after saving. |

**Check for a match.** Compare every normalized number with existing contacts. Staff can correct the number, confirm an existing person or add someone else who shares it. Separately choose whether to update a specific event or create a new one. Never merge people or events on phone alone.

**Quote details.** Entering the first amount opens the details. Tap the saved amount to edit it. Cancel discards that edit. A price change keeps the other terms, never changes the stage and never sends anything. Record an external send separately to keep its exact terms and time in Progress updates. If an older event has several offers without a confirmed price, check its history before confirming the event quote.

**Save.** Resolve matches and save the event. A new event opens in Event details with an optional New reminder sheet. Dismiss to skip, or enter a task and choose a future date and time in India. Updates to existing events and replayed saves open without prompting. Add more reminders at the bottom of Event details. Complete each independently from here or Today. Delete from Edit or swipe left, then use Undo to restore it. Uncheck a completed reminder on Today to reopen it.

## 2. Find and manage an event

Each list row shows the customer, date or range, function summary, quoted amount, inquiry stage, visit status and rep photo. The top-right filter opens multi-select controls for **sales associate, inquiry stage, site visit and date status**. Lost inquiries stay hidden until staff choose Lost or All stages. Search offers to show lost matches. Show selected people as photos and other filters as short tags. Keep search, filters and scroll position when returning.

The record has two tabs.

- **Event details** shows the expanded intake information, current quote, original photos, visit history and optional reminders. Change the primary contact or unlink a person from this event. Number each function and show its guest count. Add or edit one function at a time. Confirm deletion in a bottom sheet and offer Undo for five seconds in a top toast.
- **Progress updates** shows dated activity and private staff notes. Record the author and time automatically. Include visits, assignments, quote decisions and stage changes. Keep the composer at the bottom. Switching tabs preserves the reader’s place.

**Log a visit** records a past or current visit. **Schedule a visit** creates an upcoming appointment that can be edited. Both need only a date and time. Count a scheduled visit once, when marked complete. Staff can delete either kind after confirming.

**WhatsApp history is a read-only mock for this release.** Use synthetic examples only. Flag shared numbers without guessing who wrote a message. Tap a contact to see that person’s available messages. The phone icon starts a call. Last contacted means the latest verified WhatsApp message the team sent to that person. An incoming reply never resets it. Distinguish missing access from an empty conversation. Keep sending in WhatsApp.

## 3. Record the outcome

| Situation | What happens |
| --- | --- |
| New inquiry | The event stays open. A budget or estimated price alone does not change its stage. |
| Quote sent | The rep chooses this after sharing a quote externally, with or without an amount on file. Recording the offer preserves its terms and amount. |
| Pre-confirmed | Automatic when any function’s date is held. The deal looks likely but nothing is agreed. Releasing the last hold restores the previous stage. |
| Confirmed | Automatic when Booking confirms any function. Show how many functions are confirmed. Keep reminders open until all are. |
| Quote declined | Choose Lost in Change stage, then Price too high, Date unavailable, Chose another venue, Event cancelled or Other. Only Other requires a note. |
| No response | Record this separately from a customer declining. In either path, only **Mark as lost** closes the event and clears open work. |
| Lost | Show the reason and note with the original quote. Log amount, reason, rep and time in Progress updates. Reopen it by choosing New inquiry or Quote sent. Closed reminders stay closed. Keep the decision history. |

## Planned extensions and open decisions

These jobs are in Linear. The current Paper screens cover only part of each flow.

- **Team review.** Rafica uses filtered Events to review work and transfer event ownership. Editing a task or changing the event owner preserves the task’s assignee.
- **Availability by function.** Follow the [mobile proposal](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2) and [FunctionAvailability](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa3). Check each venue and time in Booking. Review the customer, guests and schedule before confirming a Preconfirmed hold. Show who holds it. Other events’ holds are read-only. Staff can open confirmed bookings in Booking. Review every affected slot before releasing this event’s hold to Inquiry. Retain notes, history and unrelated links. Keep follow-ups open for unresolved functions and flag later cancellations for review.
- **Before rollout.** Agree which paper forms are still live and pilot a small reviewed batch. Check Booking’s calendar with a second rep after placing and releasing a hold. Test a routine intake in under a minute and rescheduling in under 15 seconds with staff.

## Delivery order

Start with staff access and a single-function event that staff can save and find. Expand the form and daily work in parallel. Add quote outcomes and per-function availability, then scan paper forms. Defer live WhatsApp access and sync until approved.

## Product boundaries

Ship a separately installable staff-only mobile PWA at /crm in the same SPA. Share the existing Supabase database. Reuse existing tables where ownership fits and keep CRM-specific records in dedicated tables. Use E.164 numbers, India time and INR. Restrict original photos and chats to authorized staff. Preserve unknown values separately from zero or No.

Booking continues to own availability, holds, confirmations and payments. Leave its screens and tables unchanged. The approved exception is its save checks against overlapping reservations and stale edits. Exclude a separate inbox or review tab, automatic event creation from chats, outbound messaging, campaigns, personal chat imports, standalone stay sales and payment tracking.
