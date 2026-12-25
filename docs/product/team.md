# The team and how they work

The CRM is for a handful of people selling events from their phones, often
while standing in the venue. Everything else in this guide follows from that.

## Who they are

| Person | What they do | In the CRM |
| --- | --- | --- |
| **Tejas** | Main sales rep. Answers inquiries, shows people round, quotes, takes payments, then hands over to operations. | Daily user |
| **Yasmin** | Main sales rep, doing the same work. | Daily user |
| **Indhu** | Sales rep, very part-time. | Occasional user |
| **Rafica** | Leads the business. Goes through open inquiries with the team and settles prices outside the usual range. | Reviews work with the reps |
| **On-site operations** | Runs the event once it is sold. Does no selling. | Not a user |

The product centres on three people: Tejas, Yasmin and Rafica. (D 403)

Booking spells two names "Thejas" and "Yasmeen". Those are the same people.
Never use a name to decide access or ownership.

Every approved person can see and edit every event. Ownership says who is
responsible. History says who did what. **Decided** (D 6425)

## What they are like to design for

**They are not technical, and the product owner says so repeatedly.** "They're
not very technically inclined." "The people that are using it are not that
technically astute so they need something simple." (K 142, K 584) They are
also not beginners. They run a business through WhatsApp all day, sending
photos, voice notes, videos, locations and documents. The gap is with office
software: menus, modules, pipelines, settings and required fields.

What that means in practice:

- They will use what looks like something they already know: a message list, a
  to-do list, a paper form.
- They will not explore. If the next step is not obvious, it does not get done.
- CRM vocabulary does not help them. Use their words.
- They read by scanning. Hidden or collapsed detail is missed detail.

**They live on their phones.** "They don't really sit on their laptops very
often. It's important that we can do stuff from our phones." (K 142) The
product owner asked for mobile only from the first design. (D 92) Booking is
already installed on their home screens, so they know that way of working.

**They are interrupted.** A call arrives halfway through a form. A family turns
up with little notice. A phone may be handed to a colleague during leave.
Drafts have to survive, and one person's private data has to clear when
another signs in.

**They work with customers who are also busy.** Customers mostly write from
late morning to early evening. They mix English, Tamil, Telugu and Hindi, and
some write from abroad. (K 514, K 567)

## A normal day, as far as we know

Nobody has written down a rep's real day. This is pieced together from the
brief, real forms and a month of chats.

1. Messages arrived overnight. Someone answers them in the morning.
2. Calls come in through the day. Many customers phone first, and most of what
   is said is never written down.
3. A serious event inquiry gets a **paper form**, during a call or, more
   often, a site visit.
4. The rep works out a price on the form and shares it by message, voice note
   or photo.
5. The form goes into **one binder** the reps carry around.
6. On the back, the rep writes the next step. In practice that is a date and
   the word "call".
7. When a deal looks close, the rep opens Booking for the first time and
   blocks the date as Preconfirmed.
8. When the customer commits, the rep changes it to Confirmed, enters the
   amount and records payment there.
9. Operations takes over for the event itself.

The product owner believes the team does not use Booking's Inquiry or
Quotation statuses. (D 403)

## The review with Rafica

A few times a week, Rafica sits down with the team and they go through the
binder one form at a time. For each customer they agree what happens next and
who does it. (D 403)

This is how the business keeps reps accountable, and it is the weakest part of
the paper system. It takes time to flip through. Nothing shows what is
overdue. When a lead dies the form is torn up, so nobody can see why business
is being lost.

The CRM has to serve this meeting. How it should is
[still open](open-questions.md#the-review-with-rafica).

## Habits worth designing around

- **The phone's address book is their database.** Contacts are saved with a
  name, a date, venue initials and sometimes a head count. BH is Blue House, GH
  Glass House, ML Meadow Lane, VA Villa Armati and LC Le Chalet. (K 567)
- **Prices often live in a voice note or a photo.** Later, nobody can check
  what was included.
- **A follow-up has no detail.** The date gets written. The reason does not.
- **Handovers are verbal.** A colleague is asked to call, and nothing records
  whether they did.
- **They fill in what helps them and skip the rest.** On ten real forms, the
  budget and the sales associate's name were blank every time. See
  [the paper form](paper-form.md#how-staff-really-fill-it-in).

## What they will not do

The Kommo trial showed this clearly, though the two main reps had not been
given logins, so it shows non-adoption rather than rejection. (K 528, K 579)

- **Work in a second messaging app.** Almost every reply still came from WhatsApp.
- **Move a lead between stages for the system's benefit.** Finished bookings
  still said New Inquiry.
- **Fill in fields after the conversation has moved on.** No real lead had any.

So a step only survives if it helps the rep at that moment. Anything that
exists only to keep the CRM tidy should happen by itself. Holding a date
moves the stage. Logging a visit writes the history. Saving an event sets the
owner.

## Principles set for them

From the original brief and never contradicted since: (K 0)

- "Do not force employees to change how they communicate with customers unless
  there is a compelling benefit. Prioritize adoption and simplicity over
  technical sophistication."
- "Follow-ups must never depend on someone's memory."
- "Minimal manual data entry."
- "AI should reduce administrative work, not create another complicated application."
- Make the basic sales workflow reliable before adding automation.

## Getting someone started

- A rep keeps their Booking phone number and password. Someone then approves
  that account for the CRM. There is no sign-up screen.
- Give CRM access only to people already trusted with Booking. The two cannot
  be separated yet.
- The CRM accepts Indian and US numbers. Booking's own sign-in accepts Indian
  numbers only.
- The CRM and Booking are separate home-screen apps at separate addresses.
  Anyone who installed the CRM before 18 December must delete the old icon and
  add it again from the new address.
