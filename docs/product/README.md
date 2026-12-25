# Blue House CRM: product guide

These pages explain who the CRM is for, how the work flows, and why each part
is the way it is. They come from the conversations in which the product was
designed and built, 10–18 December 2026.

The [product brief](../../CRM-MVP.md) is the short version of what the CRM
does. The [data model](../architecture/crm-data-model.md) covers storage and
rules in code. Come here for the reasons, the detail and the ideas that were
already tried.

## Start here

| Page | Read it when you need to know |
| --- | --- |
| [The team](team.md) | Who uses the CRM, how they work and what they will not do |
| [The customer's journey](customer-journey.md) | How an inquiry moves from first contact to the event, and where it goes wrong |
| [Booking and CRM](booking-and-crm.md) | How the two apps differ, what they share and where they meet |
| [Design guide](design.md) | How screens should look, read and behave, and how the product owner judges them |

## Each part of the product

| Page | Covers |
| --- | --- |
| [The paper form](paper-form.md) | What is on the form, how staff really fill it in, what is ambiguous |
| [Capturing an inquiry](capturing-an-inquiry.md) | The + button, scanning, manual entry, contacts, functions, dates, review and save |
| [The event record](event-record.md) | Event details, contacts, visits, notes and Progress updates |
| [Quotes](quotes.md) | What a quote holds today and why this area is still open |
| [Stages and holds](stages-and-holds.md) | The five stages, holding and releasing dates, edge cases |
| [Reminders and Today](reminders-and-today.md) | How follow-up works, the core reason the CRM exists |
| [Finding events](finding-events.md) | The list, search, filters and lost inquiries |
| [WhatsApp](whatsapp.md) | What the CRM will and will not do with messages |

## Background and loose ends

| Page | Covers |
| --- | --- |
| [Why we built our own](why-we-built-our-own.md) | What happened with Zoho and Kommo |
| [Lessons from building it](lessons.md) | Failures that taught us something about real use |
| [Open questions](open-questions.md) | Undecided points and choices nobody has confirmed |

## Two kinds of statement

A shipped feature is not proof that anyone asked for it. Agents filled gaps
where no design existed, and some of that work was later deleted. So these
pages mark the difference:

- **Decided** means the product owner said it or agreed to it. Ask before changing it.
- **Default** means an agent chose it while building and nobody has confirmed
  it. Change it if you have a good reason, and say so.

"Product owner" here means the person directing this work, not a CRM user.
Text in quotation marks is their wording. They often dictate, so quotes are
trimmed and tidied for reading. Use the reference for the exact words.

## Sources

References such as `(D 8947)` give a conversation and a position in it. They
are T3 Code threads, readable only on the product owner's machine.

| Code | Thread | What it covers |
| --- | --- | --- |
| D | Design, `566d9be3` | Most product and design decisions |
| L | Open the login screen, `995fbd98` | Feedback from using the app on a phone |
| C | Main Conductor, `mcp:launch:e601d415` | Building, testing and merging |
| H | CRM on its own web address, `mcp:ceab6358` | Separate addresses for the two apps |
| K | Blue House Events Zoho CRM Setup, `c25ac9e3` | The Zoho and Kommo trials, real forms and chats |

`D 403` is a background brief another agent wrote at the product owner's
request. Most facts about the team come from it. Findings about chats come
from AI readers with light spot checks, so treat them as good leads.

## Keeping this current

Update the page in the same change that alters the behavior. Replace the old
statement and add a line on what it replaced and why.

**This repository is public.** Leave out customer details, prices charged to
anyone, credentials, account information and private staff matters.
