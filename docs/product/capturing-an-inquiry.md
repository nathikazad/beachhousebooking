# Capturing an inquiry

The job is to get an inquiry into the CRM while the customer is still talking,
without losing anything the paper form would have kept. The target is under a
minute for a simple one. That has not been tested with staff.

## Starting

The **+** sits in the middle of the bottom bar, between Today and Events. "Like a
nice circle in the middle and then tabs around that." (D 767) It opens **New
event** with two choices:

- **Scan a paper form** — "Check the details before saving."
- **Enter details** — "For a call, WhatsApp or walk-in."

Both end at the same review, the same number check and the same save. **Decided**

## Scanning

1. Photograph the front, then the back. Either can be retaken or chosen from Photos.
2. The rep asks the app to read both pages into a **draft**.
3. The rep checks it against the photos. Doubtful values are flagged.
4. Uploading puts photos in a private draft. Only **Save event** creates or
   updates the event and attaches the photos the rep kept.

**The draft is a suggestion.** During testing the reader confidently filled in a
price that had been covered up. So budget, prices, deposit and overnight answers
always need a person to compare them with the photo, however sure the reader
seems. **Default**, and worth keeping.

A few rules protect the rep's work. Reading again never overwrites a correction.
An unreadable page adds nothing. If reading fails, both photos stay and the rep
can type instead. A written next step never becomes a reminder by itself.

**Photos.** Ordinary phone photos must work and must still look good. (L 2153,
L 2196) Under 4 MB they are kept untouched. Larger ones are re-saved at up to
4,096 px, stepping down only if needed. A truly lossless copy was tried and came
out bigger than the original. The limit exists because the host refuses large
uploads.

The product owner chose OpenAI as the reader (D 7197) and asked for it to be
switched on in production on 18 December. The [scan guide](../../spa/src/components/crm/photos/SCAN.md)
lists checks that should be on record.

### Front and back photos

**Current app.** After the front, **Check photo** offers **Add back page** while
the main action leads to typing. This was "a little bit confusing" (D 8710).
The first Paper revision still made the rep wait for the front upload.

**Default · Paper proposal, 25 December 2026.** This has yet to ship or be tried
with staff. The rep can turn over the paper while the first photo uploads.

1. [Photograph the front](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2/aHMP).
   The camera stays open. **Turn the form over** means moving the paper.
   Keep the shutter in the same place. Offer a camera switch only if needed.
2. Photograph the back. Show progress on each thumbnail. A tick means uploaded
   to this draft. Require a fresh tap for each photo and for reading so a
   double tap cannot capture the same side twice or start a scan.
3. [Check both photos](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2/aHN9).
   Tap either side to inspect it or retake it directly. **Read both sides** is
   available once both uploads finish. **Cancel reading** returns to the pair.
   [Review the form](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2/aBVJ)
   names what needs checking. Saving is still a separate step.

| If something interrupts the scan | What the rep can do |
| --- | --- |
| Camera access is off | Choose that side from Photos, try the camera again or type |
| [An upload fails](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2/aHNY) | Retry just that side. For an unusable image, replace it. A failed retake offers the previous photo |
| The rep changes a photo | Keep the other side and typed details. Discard an outdated reading. Compare any new reading with existing edits |
| Reading fails or is off | Retry reading when available, or type with both photos |
| [The rep switches to typing](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2/aHU0) | Back or **Type instead** keeps photos in the open draft. **Review photos** returns to them. With no photos, Back leaves the initial camera |
| [Only one side worked](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2/aHTF) | Choose to keep just that side, discard the photos or cancel. Never attach a failed image. Discarding photos leaves typed details alone |

Going back within the draft is different from reloading. A reload loses
unsaved changes. See the [photo lifecycle](../../spa/src/components/crm/photos/README.md)
for upload retries, draft expiry and attachment on save.

## Entering details

Four steps, one main button each: **Primary contact**, **Functions**, **Budget and
quote**, **Review the event**.

An earlier version let people open six sections in any order. It was replaced
because nobody could tell what to do next. (D 1061) The steps were then cut from
five to four by moving venues and services into each function.

### 1. Primary contact

- Name and mobile number. Next stays off until both are valid.
- **Relationship or role**, a dropdown: Bride, Groom, Parent, Sibling, Wedding
  planner, Friend, Other. Optional.
- Bride's name, if the caller is someone else.
- **Inquiry source**, a dropdown: Google, Walk-in, WhatsApp, Phone call,
  Instagram, Referral, Other. It starts empty so the app never invents how
  someone found the venue.
- Date received, which matters when entering an older paper form.
- Any number of other contacts. An earlier version allowed only one more, but
  several relatives often help. (D 1004, D 1267)

**Every contact needs a phone number.** Agents suggested making it optional for
additional contacts. The answer was "Require it." (D 6425)

Source used to be two questions: how they contacted us and how they heard about
us. "This seems confusing. There's options right above it." (Paper comment, 17
December) They became one.

### 2. Functions

Each function has its own name, guest count, date, times, venues and services.
The rep can add as many as needed.

- **Name**, with suggestions such as Haldi, Mehendi, Sangeet, Wedding and Reception.
- **Venues**, pick all that apply: Blue House, Glass House, Meadow Lane, Villa
  Armati, Annex, Le Chalet, Daffodil.
- **Services**: DJ, Kitchen, Valet parking, Beach setup, Overnight stay. Each can
  be Yes, No, Unsure, or left blank.

**Blank, Unsure and No are three different facts.** Blank means nobody asked.
Unsure means the customer doesn't know yet. The rep needs to know which.

Choosing a venue is a request. It reserves nothing.

### Function dates

Customers know different amounts, so a date can be: **Decided** (D 8412)

| Choice | What the form shows |
| --- | --- |
| Exact date | The day, plus start and end times |
| Month only | "February 2027", no times |
| Not decided | "Not decided", no times |

- Tapping Date opens a sheet with the three choices. Exact date comes first,
  with no day filled in.
- Times appear only for an exact date. Seeing times while choosing a date was
  confusing. (D 8469)
- **A new function copies the previous function's date**, and how certain it is.
  Functions often share a day. (D 8424) Only the date is copied, and only once:
  changing one later never changes the other.
- Moving from an exact date to something less certain clears the day and times,
  but only when the rep taps Done.
- A month is stored as a month, never as the 1st. A month going by does not
  mark anything late or lost.
- A scan keeps exactly what was written. It never copies dates between functions.

### 3. Budget and quote

Customer budget and quoted amount, both optional. "Enter what you know. Leave
the rest blank if you haven't discussed pricing yet." Entering an amount opens
the quote details. See [Quotes](quotes.md).

### 4. Review

Every value in one scroll, in the same order as the saved event. **Edit** opens
one section. Done returns to the same place. That return path was asked for
specifically: "it just doesn't seem clear, when you hit done, what happens."
(D 1361)

## Checking for someone we already know

Before saving, the app compares every phone number with existing contacts. If
one matches, the rep decides two separate things:

1. **Is this the same person?** Families share numbers, so a match proves nothing.
   The rep can choose the existing person, add a different person with the same
   number, or correct the number.
2. **Is this the same event?** Update the existing event or create a new one.

The app never merges people or events by itself. **Decided** (D 6425)

Adding to an existing event fills blank fields and never replaces what is
there. The original owner stays. What the caller said is kept in Progress
updates.

## Saving

The new event opens on Event details, with the reminder sheet over it once. The
person who saved it is its owner. "That's just going to be by default the person
who's creating it." (L 1487) Ownership can be changed later.

## What was removed, and why

| Removed | Reason |
| --- | --- |
| "What are they handling?" on contacts | None given |
| Service notes and schedule notes | "No longer necessary" (L 1487) |
| "What did you promise?" and next step | "This was confusing and I don't think we need this anymore" (Paper comment) |
| Event notes during intake | "Also unnecessary". Notes on a saved event stay |
| Progress update on the review page | "I don't think we need that" |
| Owner picker on the review page | The creator is the owner |
| Overnight stay details | One answer is enough (D 7737) |
| Paper form number | See [the paper form](paper-form.md#fields-the-crm-no-longer-has) |
| Follow-up step before saving | Became an optional reminder after saving |

Notes during intake and Notes on a saved event are the same stored field. When
asked, the product owner chose to remove only the intake box. (L 1498)
