# Reminders and Today

This is why the CRM exists. Bookings were lost because nobody called back at the
right later time. (D 403) If this part does not work for the reps, the rest is
a tidier binder.

## Reminders

"Almost like the reminders app on iOS, which is what would be considered
maximally useful." (D 7931)

A reminder is **something to do** and **a date and time**. Nothing else.

- It belongs to the rep who made it. Editing a colleague's reminder doesn't take
  it from them.
- An event can have any number, including none.
- It must be in the future, in India time.
- Tap the circle to complete it. Tap the text to edit. Swipe left to delete,
  with Undo.
- A completed one can be unchecked from Today. (L 1338) If it is due later, it
  leaves Today until that day.

### When it is offered

Right after a **new** event is saved, the reminder sheet opens over it. One swipe
closes it. After that the rep uses **Add reminder** at the bottom of Event
details.

The product owner went back and forth on this, so the reasoning matters:

1. First the sheet opened after saving.
2. Then it didn't, because the event page and its Add button needed to be
   visible. (D 8001)
3. Then it opened again. "They have to remember to hit add reminder. That little
   bottom sheet should show up immediately. They can dismiss that if they want."
   (D 8285)

It opens once. Not after an edit, a reload, going back, or adding to an existing
event. **Default**

### What it replaced

**Plan follow-up** was a required step before saving. It asked who to contact,
who would follow up, what happens next (Call, Send quote, Visit, Other), when,
and for a note. Finishing the last one forced you to create another. "The plan
follow-up screen, I think, is very confusing." (D 7931)

| Removed | Why |
| --- | --- |
| Who will follow up | "You should just default to the current sales rep" |
| What happens next | "Unnecessary" |
| Who to contact | Kept at first, then "remove this" (Paper comment) |
| Shortcuts: Later today, Tomorrow, In 3 days, Next week | Drawn, then "I don't like it, let's just do the custom date and time" (D 8185) |
| At least one per open event | A rep must be able to save without one |

### The trade-off to watch

The original brief said every lead must have a next action, and "follow-ups must
never depend on someone's memory". (K 0) Making reminders optional gives some of
that up, in exchange for a step people will actually use. Two gaps follow:

- **Nothing shows open inquiries with no reminder.** They can go quiet the same
  way a form in the binder did.
- **Nothing reaches a rep who doesn't open the app.** There are no notifications.

If follow-ups are still being missed, start there.

## Today

Today is the first screen. It answers "who do I need to deal with now?"

- **Overdue** comes first, with late times in red.
- **Today** has reminders due today and scheduled visits.
- **Completed today** shows what is done, and can be undone.

Reminders shown are the rep's own. Visits follow the event's owner. Tapping a
reminder edits it. Tapping a visit opens that exact visit, not just the event.

With nothing due, it says "You're all caught up", with a small sunrise and a way
to Events. It appears only when the day really is clear, never while loading or
after an error.

### What Today is not

Agents once built a much larger Today, with call outcomes, quick replies and
follow-up scripts, as part of a 44-screen expansion. "None of that really makes
sense. I don't like the follow-up stuff either. Actually a lot of the custom
stuff that you added doesn't really make sense." (D 1864) It was all deleted.
The lesson is to walk through a workflow with the product owner before drawing
it.

A **Team review** button also sat in the header. It only opened Events, and the
product owner didn't recognise it: "what is team review?" (L 587) It was removed
"for now". The need behind it is real. See
[open questions](open-questions.md#the-review-with-rafica).

### Still undecided

The product owner asked what the core job of Today should be. (D 7157) An agent
proposed that for each customer it should answer: who needs attention, why, what
happened last and what happens next. That was never discussed. Today currently
answers the first and part of the second.
