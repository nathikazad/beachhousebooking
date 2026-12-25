# Lessons from building it

Most of these came from testing the app the way a rep would use it. Each was a
real failure, usually found before staff met it. They are written as rules so
the next feature doesn't have to learn them again. The
[architecture principles](../architecture/principles.md) cover the general case.

## Phones lose connections

- **A lost reply is not a failed save.** The server may have saved. Check before
  offering a retry, and make a repeated save harmless.
- **"Saved, but couldn't refresh" is its own state.** Say so. Retry only the
  refresh.
- **Closing a sheet after a timeout must not forget the attempt**, or trying again
  logs a second visit.
- **An old retry must not undo a newer decision** by someone else.

## People type while things happen

- **Never cut text silently.** Four places accepted a long note, said it was
  saved and kept only part of it. One lost an accessibility request. Show the
  limit, keep the draft and block the save.
- **Back closes the top thing first.** It once skipped an open menu and threw
  away the form behind it.
- **A background check must not wipe a form.** Returning to the app triggers an
  access check. Drafts have to survive it.
- **A conflict keeps both versions.** A colleague's unrelated note once erased a
  whole form.
- **Enter in a picker must not submit the page around it.**
- **A double tap is not two decisions.** The second tap once confirmed a hold.

## Several people share the work

- **Confirm what was reviewed.** If the quote, contact or booking changed while a
  rep was reading, ask them to look again.
- **Check again at the moment of writing.** Two reps can both see a free date.
- **When someone else got there first, offer a way out.** One screen told the
  losing rep to refresh for ever.
- **A failed check clears the old answer.** "Available" once stayed on screen
  after a check failed.
- **People share phone numbers.** One test number matched 23 contacts on 21 events.

## The app must keep its promises

- **If the text says it, it must be true.** The app once promised that notes from
  a repeat inquiry were kept, and no rep could find them.
- **Unknown is not zero.** A missing old amount appeared as ₹0.
- **Confirming nothing changes nothing.** Pressing Done on "Not decided" once
  erased a saved time.
- **India time, everywhere.** A reminder completed around midnight landed on the
  wrong day.

## Releases overlap with real use

- **Old tabs outlive a release.** Someone will still have yesterday's version
  open. Accept what it sends or refuse it clearly.
- **Remove a column in two releases.** Stop using it, then delete it later.
- **Phones may be shared.** Signing out clears private data at once.
- **The two apps share a database.** A CRM change must not slow or alter Booking.

## Working on the product

- **Merged is not live, and live is not used.** Say which one you mean.
- **Existing behavior is not proof of a decision.** Several flows were built with
  no design because an issue needed an answer. When asked, the product owner
  wanted a list of all of them. (D 6889)
- **"Remove" means the screen and the stored data.** (L 209, L 1487) If removing
  one thing would take another with it, ask once.
- **Take the reported symptom literally.** The product owner said a screen flashed
  when switching tabs. An agent blamed an expired session. The tab switch was
  the cause. (L 1787)
- **Test by using it.** Automated tests passed overnight, and opening an event
  crashed the next morning. (D 6695)
- **Fix data loss, wrong business behavior and booking risk first.** Cosmetic
  issues wait.
