# The paper form

The form is the nearest thing the team has to a CRM. It was the starting point
for intake: every field on it had to have a home in the app, on both the scan
and manual paths. (D 931) Some of those fields were later removed on purpose.

This page describes the form and how it is used. The
[scan guide](../../spa/src/components/crm/photos/SCAN.md) covers how the app
reads it. Findings come from two batches of real forms: eight fronts, and ten
complete forms filled in during December 2026. No customer details are
recorded here.

## What is printed on it

**Front**

1. Name of the bride, phone number, today's date
2. How did you learn about us?
3. Which events are you planning?
4. Two identical event panels, each with:
   - Event name, number of people, date and time
   - Venues, as tick boxes: Blue House, Glass House, Annex, Meadow Lane, Le
     Chalet, Villa Armati
   - DJ, kitchen, valet, overnight accommodation and beach setup, each Yes or No
   - "How many people", with an unlabelled Yes/No under it
5. An open area for the quote

**Back**

1. General budget
2. What are next steps? "Write down a todo list of things that the customer is
   expecting from us"
3. Four progress updates, each with a date, sales associate and notes

## How staff really fill it in

| Part | On the ten complete forms |
| --- | --- |
| Quote | Always filled. In practice the form is the quote sheet too |
| Next steps | Always filled, but as a date or a few words, usually "call" |
| General budget | Never filled |
| Sales associate name | Never filled |
| Progress updates | One form, date only |
| Name of the bride | Usually whoever called, often not the bride |
| Exact date | Seven. The other three had only a month |
| Year | Almost never written |
| Check-in and check-out | Written in the margin, because the form has no place for them |
| Functions | Six had one, three had two, one had three. Three do not fit two panels |
| Printed "No" | Usually ticked properly, so No and blank mean different things |

Two lessons for the app:

- **A field being on the form does not mean anyone needs it.** Budget and
  associate were printed for years and left empty. The associate is now
  recorded automatically.
- **What staff squeeze into the margin is a real need.** Overnight timings are
  the example. The CRM once had fields for them and they were removed, so that
  detail now goes in Notes.

## What a typical event looks like

A wedding, sometimes with a reception the evening before. A few hundred guests,
with a different count for each function. Weddings are mostly early morning and
receptions run into the evening. Blue House, Glass House and Annex are usually
taken together. Kitchen, valet, beach setup, DJ and an overnight stay are all
common, and differ by function: a DJ for the evening, none for the morning.

The quote is normally one total for a bundle, plus GST and a refundable
deposit. A few forms offered an optional extra villa or alternative packages,
and several carried a second, lower figure.

## What is ambiguous

| Mark | Problem | What the app does |
| --- | --- | --- |
| "How many people" beside valet | Could be overnight guests or valet. Nobody has confirmed | Ignores it |
| The Yes/No under it | No label at all | Ignores it |
| Numbers in the top corner | On one batch they were added to match fronts with backs | Ignores them |
| A second price | Offer, counter-offer or final? | Keeps the photo for staff to check after save |
| Crossed-out amounts | Same question | Keeps the photo for review |
| A date with no year | Needs a person to decide | Flags it |
| "Rooms for changing" | Not an overnight stay | A person has to notice |

The app never fills a gap by guessing or by copying from another function.

## Fields the CRM no longer has

| Paper field | What happened |
| --- | --- |
| Form number | Removed. The product owner didn't recognise the field, and nobody could say what the handwritten numbers meant |
| Number of overnight guests, property, times | Removed. Overnight stay is one answer per function (D 7737) |
| Next steps | Not a field. A rep adds a reminder after saving. The scan shows the written step for comparison |
| Progress updates | Shown from the scan for comparison. Not copied into history, because the CRM cannot vouch for who wrote them or when |
| Optional extras and other terms | Removed. What's included can hold them (L 1870) |

## Moving the binder across

The original plan was to photograph open forms and bring them in with their
photos attached. It still depends on people: which forms are live, how many
there are, and who photographs and checks them. See
[open questions](open-questions.md#paper-forms-and-scanning).
