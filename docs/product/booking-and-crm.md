# Booking and CRM

Two apps for one team. **The CRM wins the customer. Booking runs the
reservation.** They share code, a database and a deployment, and they meet at
one point: the hold.

## Who owns what

| | Booking | CRM |
| --- | --- | --- |
| Covers | Stays and events | Events only |
| Starts | When a date is close to being taken | At the first call, visit or paper form |
| Owns | Availability, holds, confirmations, cancellations, payments | Inquiries, contacts, functions, quotes, visits, reminders, sales history |
| Never does | Chase a customer | Decide availability or record a payment |

Booking came first and staff rely on it daily. The CRM was layered on top, and
the product owner asked that Booking's screens, behavior and data stay as they
were. (D 6537)

One exception was approved. Booking's save now refuses overlapping reservations
and stale edits, because two reps could otherwise hold the same date. (C 17685)
Ask before making another.

## What happens around a hold

| Action | In Booking | In the CRM |
| --- | --- | --- |
| Rep taps **Hold date** in the CRM | A Preconfirmed reservation is created and blocks the date | The event becomes Pre-confirmed |
| Rep taps **Release hold** in the CRM | It returns to Inquiry and frees the date | The event returns to its earlier stage |
| Staff confirm it in Booking | Status becomes Confirmed. Payment is recorded there | The event becomes Confirmed |
| Staff cancel it in Booking | The date is freed | The event drops back to match what is left |
| Staff create a hold directly in Booking | A normal reservation | Shows as "Held in Booking". It is not linked to an event |

The CRM reads Booking live when an event is opened, and never keeps its own
answer about availability. If Booking can't be reached, it says so and offers
no hold.

A reservation created by a hold carries the customer, venues, dates, times and
guests. It does not carry the quote or notes. A later change to the guest count
in the CRM does not change Booking. Both numbers are shown.

For the full rules and edge cases, read [Stages and holds](stages-and-holds.md).

## What they share

| Shared | What it means for you |
| --- | --- |
| **One Next.js app in `spa/`** | CRM code lives in the `crm` folders under `components`, `pages`, `pages/api` and `utils/lib`. A change to shared code can affect both |
| **One Supabase database** | CRM tables are `public.crm_*` and the `crm_private` schema. Changes to reservations go through Booking's own save logic |
| **One Vercel project** | Both go live from the same push to `main`. A bad release can break both |
| **One set of staff accounts** | The same phone number and password work in both |

## What is separate

- **Address and icon.** Booking is at `beachhousebooking-hr.vercel.app` and the CRM
  at `bluehouse-crm.vercel.app`. Each is installed on the home screen by itself.
  They once shared an address, and Booking's installed app captured CRM links
  and left reps with no way back. Locally and in previews they share one
  address, with the CRM at `/crm`.
- **Sign-in.** Staff sign in to each app separately. The CRM also needs an approved
  `crm_staff` record. Signing out of the CRM leaves Booking signed in.
  Signing out of Booking can also end the CRM session.
- **Design.** The CRM has its own components and look. Don't restyle Booking to match.
- **Offline.** Booking keeps an offline copy of bookings. The CRM stores no records
  on the phone.

Links between the apps use `appUrl()` in [`crm-path.js`](../../spa/crm-path.js) and
open in a new tab. On an iPhone that is the browser, not the other installed app.

## Known limits

- **CRM access can't be given without Booking access.** Any staff account can also
  change bookings. Only approve people trusted with both.
- **Annex and Daffodil can't be held from the CRM**, because it has no matching
  Booking calendar for them. See [open questions](open-questions.md#venues).
- **Similar words mean different things.** Booking also has Inquiry and Quotation
  statuses. They are not the CRM's stages, and the CRM does not read them as sales
  progress.

## Where to look

| For | Read |
| --- | --- |
| Hold and coverage rules in code | [Data model](../architecture/crm-data-model.md#verified-booking-coverage) |
| CRM routes, sessions and local setup | [CRM README](../../spa/src/components/crm/README.md) |
| Address routing | [`vercel.json`](../../vercel.json) and [`crm-path.js`](../../spa/crm-path.js) |
| Releasing | [Ship it](../../.agents/skills/shipit/SKILL.md) |
