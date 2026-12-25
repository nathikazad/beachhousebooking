# Open questions

What nobody has decided, and what was decided by default. When one is settled,
move the answer to its page and delete it here.

## Needs the product owner or the team

### Quotes

1. **How does the team prepare and send a quote today, and what slows them
   down?** This comes before any new quote feature. See
   [what is missing](quotes.md#what-is-missing).
2. What should happen when an event says Quote sent but no offer is on file?

### The review with Rafica

Three of the eight agreed jobs belong here, and none has a finished answer.

3. How should the review work in the app? One suggestion is filtered Events.
   Another is stepping through customers one at a time, like the binder. A
   designed version was removed with a larger batch, not judged on its own.
4. How does Rafica see what is overdue across the team? Today shows only a rep's
   own reminders.
5. How does she see why business is being lost? Reasons are recorded, but
   nothing adds them up.

### Follow-up

6. Should the app show open inquiries that have no reminder?
7. Should it send notifications? Without them, a reminder only works if the rep
   opens the app.
8. What should Today answer beyond what is due?
9. Should there be a way to park a customer who is not ready for months? The first
   brief called this On Hold and said it "must remain distinct from Lost".
   (K 0) It was left out of the later stage list without discussion.

### Venues

10. **Is the CRM's Daffodil the same place as Booking's Castle?** Booking now shows
    Castle as Daffodil. The CRM still treats Daffodil as having no calendar, so
    it cannot be held.
11. What about Annex? It has the same limit, and on real forms it is usually taken
    together with Blue House and Glass House. If so, most large weddings can't be
    held from the CRM. **Worth checking early.**

### Paper forms and scanning

12. Which paper forms are still live, how many are there, and who photographs and
    checks them? (BH-26)
13. What do "How many people" beside valet, and the unlabelled Yes/No under it,
    mean?
14. How accurate is scanning on real handwriting? Only three masked samples were
    measured. The [scan guide](../../spa/src/components/crm/photos/SCAN.md) lists
    sign-offs that should be recorded.
15. Can a rep use the [two-sided scan design](capturing-an-inquiry.md#front-and-back-photos)
    without coaching, retake the front and recover from a failed back upload
    on a phone? The original handoff between sides was confusing. (D 8710)

### Smaller ones

16. Should past events be hidden from the list by default?
17. Should a hold expire, or remind the rep that it is still there?
18. Should calls and visits count towards "last contacted"?
19. How should cancelled visits and no-shows be recorded?
20. Do planners, photo shoots or repeat customers need different treatment?
21. What do reps actually use: iPhone, Android or both?

## Shipped by default, never confirmed

They work today. Confirm them or change them.

| Behavior | Page |
| --- | --- |
| One confirmed function makes the whole event Confirmed | [Stages](stages-and-holds.md#edge-cases) |
| Releasing the last hold restores the earlier stage | [Stages](stages-and-holds.md#edge-cases) |
| A hold must be released before marking an event lost | [Stages](stages-and-holds.md#edge-cases) |
| Losing an event closes everyone's reminders and visits, without saying so | [Stages](stages-and-holds.md#losing-an-inquiry) |
| The list of loss reasons | [Stages](stages-and-holds.md#losing-an-inquiry) |
| "Last contacted" ignores replies | [WhatsApp](whatsapp.md#what-is-planned) |
| Phone call, Instagram and Referral as sources, beyond the four asked for | [Capturing](capturing-an-inquiry.md#1-primary-contact) |

## Inconsistencies to tidy

- Deleting a reminder offers Undo and doesn't ask. Deleting a visit asks and
  offers no Undo.
- The account panel always shows +91, even for a US number.
- Clearing a quote still mentions "its terms", which no longer exist.
- Several controls give no response when pressed. See
  [Touch, hover and focus](design.md#touch-hover-and-focus).

## Never recorded as tested

- **On a real phone:** both apps installed side by side, and View booking between
  them. On an iPhone it opens the browser, not the installed Booking app.
- **With staff:** a routine intake in under a minute, and rescheduling in under
  15 seconds.
- **For accessibility:** a screen reader.

The rest of the backlog is in [Linear](https://linear.app/renegades/project/blue-house-crm-mobile-mvp-cf95fc60c75a).
