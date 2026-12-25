# Stages and holds

A stage says how close a customer is. A hold tells the other reps to check with
you before promising that date. The two are linked: holding a date is how a rep
says "I think this one is happening".

## The five stages

| Stage | Meaning | How it changes |
| --- | --- | --- |
| **New inquiry** | We are talking | Chosen by a rep |
| **Quote sent** | They have a price from us | Chosen by a rep. No amount needed |
| **Pre-confirmed** | The rep thinks they will sign. Nothing is paid or agreed | Automatic when a date is held |
| **Confirmed** | Booking has a confirmed reservation | Automatic from Booking |
| **Lost** | Closed without booking | Chosen by a rep, with a reason |

**Pre-confirmed is the team's own word.** The product owner's definition:
(D 8947)

> The sales rep thinks that the customer is close to signing and closing the
> deal but they haven't actually paid any money or actually agreed to anything.
> They just think it's high potential. When that happens, the user will hold the
> date on the calendar so that other sales reps can't book it yet without
> checking with that sales rep.

So a hold is a judgment, not a win. Holding every function still means
Pre-confirmed. Never count it as won in a report or show it in green.

**A site visit is not a stage.** People visit before a quote and after one, so
visits are tracked and filtered separately. (K 197, D 2756)

### Changing stage

Tapping the stage opens **Change stage**: the same five rows every time, with a
check on the current one. (D 8918)

- New inquiry and Quote sent switch straight away, in either direction.
- Lost opens the reasons.
- Pre-confirmed and Confirmed explain themselves: "Automatic when you hold a
  date" and "Automatic when confirmed in Booking".
- While an event is Pre-confirmed or Confirmed, the other rows are off. The
  sheet says how to change it: release each hold, or go to Booking.

### How the stages got here

1. New inquiry, Quote sent, Deposit paid, Paid in full, Lost.
2. Payment stages dropped, because Booking already tracks payment. Converted
   added. (D 416)
3. A menu whose options depended on the current stage. Replaced the same day:
   "Why make it conditional?" (D 8918)
4. Converted renamed **Confirmed**, and **Pre-confirmed** added. (D 8947) Before
   this, holding every function counted as Converted.

## Availability

Each function shows whether its venues are free, read live from Booking.

| What the rep sees | Meaning |
| --- | --- |
| Hold date, and nothing else | Every chosen venue is free |
| Booked, or Confirmed | There is a confirmed reservation, with a link to Booking |
| Held for this event, by a named rep | Our hold. It can be released |
| Held for another event, by a named rep | Speak to them. Read-only here |
| Held in Booking | A hold with no link to a CRM event |
| "Couldn't check availability", or similar | We don't know. No hold is offered |
| "Add a date…" | Something is missing |

Free venues say nothing, because a row for each took half the card. (L 726) A
check that failed is always visible, so silence never means "unknown".

**Hold date is hidden** for a function with only a month or no date. (D 8515) It
also needs both times and venues Booking knows about. Annex and Daffodil have no
matching calendar in the CRM, so a function that includes either cannot be held,
even if its other venues are free. Whether that is right for Daffodil is
[an open question](open-questions.md#venues).

## Holding a date

1. Tap **Hold date** on a function.
2. Check the customer, venues, date, times and guests.
3. Tap **Confirm hold**. Availability is checked again at that moment.
4. A real **Preconfirmed** reservation appears in Booking, covering every venue
   for that function. If one venue is taken, nothing is held.
5. The event becomes Pre-confirmed and shows "1 of 3 dates held".

It has to be a real reservation. "When a thing is held it should create the
'preconfirmed' slot in the current booking app." (D 7085) The test is a second
rep opening Booking and seeing that date blocked.

## Releasing a hold

1. Tap **Release hold**. The sheet lists every function, date and venue affected.
2. Choose **Release hold** or **Keep hold**.
3. The reservation goes back to **Inquiry** in Booking, which frees the date and
   keeps its history. **Decided** (C 17685)

Inquiry was chosen over Quotation, which would inflate quote reports. Deleting
the reservation was ruled out, because it destroys the record.

A rep cannot release another event's hold or a confirmed booking from the CRM.

## Edge cases

Agents wrote these answers when asked to cover them (D 8987). They shipped, and
nobody has confirmed them, so all are **Default**.

| Situation | What happens |
| --- | --- |
| One function confirmed, others held or undecided | Confirmed, "1 of 3 confirmed". The rest can still be managed |
| A confirmation is cancelled and another hold remains | Pre-confirmed. Other holds are untouched |
| The last hold is released | Back to the last stage a rep chose. Never assumed lost |
| The customer declines while a date is held | Release the hold first, then mark Lost |
| The customer declines after confirming | Handle it in Booking. Nothing is cancelled from here |
| A lost customer wants a date | Reopen the event first |
| One booking covers several functions | Each function counts once |
| Booking can't be reached, or disagrees | Keep the last known answer and say it needs checking |
| Every function is held | Reminders and visits stay open |
| Every function is confirmed | Open reminders and visits close |
| The guest count changes after a hold | Both numbers are shown. Booking is not changed |

Holds never expire. In real use they can linger, which is worth watching.

## Losing an inquiry

1. Choose **Lost**.
2. Say whether they **declined** or gave **no response**. Silence is not a
   rejection.
3. If they declined, pick a reason: Price too high, Date unavailable, Chose
   another venue, Event cancelled or Other. Only Other needs a note.
4. **Mark as lost** closes the event, and closes the whole team's open reminders
   and planned visits on it. The app does not yet say so (BH-82).

Reasons matter because the old process tore up the form and lost them. Rafica
wants to see patterns. The list itself was an agent's.

An event can be lost before any quote was sent.

**Reopening** means choosing New inquiry or Quote sent. The loss, its reason and
the old quote stay in history. Closed reminders stay closed, so a returning
customer starts with a fresh one.

## What this replaced

The first version had reps copy a summary, open Booking, create a hold, find its
number and type it back to link the two. It was never designed. Agents had
filled a gap. When the product owner met it they asked "what is this flow?" and
"did we even have designs for this to begin with?" (D 6869, D 6872)

A second attempt offered to match a hold that already existed. "This seems like
the wrong workflow and shouldn't happen?" (D 7042) The real job turned out to be
simple: **two reps must not promise the same place and time to different
families.** From that came availability on each function. The old screens were
deleted on instruction. (D 7069)
