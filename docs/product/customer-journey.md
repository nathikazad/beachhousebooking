# The customer's journey

An event sale usually takes weeks or months, involves several people from one
family, and rarely moves in a straight line. This page follows it from first
contact to after the event. For each step it says what happens in real life,
what goes wrong, and what the CRM does about it.

The real-life parts come from the brief, 18 real paper forms and a month of
WhatsApp chats. (D 403, K 528–579, K 790–949)

```mermaid
flowchart LR
  A[First contact] --> B[Finding out what they need]
  B --> C[Quote]
  C --> D[Thinking it over]
  D --> E[Date held]
  E --> F[Confirmed in Booking]
  F --> G[The event]
  D --> L[Lost]
  E --> D
  L -. comes back .-> B
  V([Site visit]) -.-> B
  V -.-> C
  V -.-> D
```

The site visit floats because it can happen at any point.

## Who the customer is

**It is rarely one person.** A bride, a parent, a sibling and a planner may all
call about the same wedding. "It's often the case that a person might be
talking to multiple people at the wedding party to organize stuff." (D 1004)
The caller is often not the bride. Family members may share a phone number. A
family can also arrive twice, once directly and once through a planner.

**One inquiry usually covers several functions.** Of ten forms, four covered
more than one, such as a reception the evening before a wedding. Each function
has its own time, guest count, venues and services. A family thinks of all of
it as one wedding, so the CRM does too.

**They know different amounts.** "They may not know the date at all. They might
know the month but not the date. They know the exact date." (D 8412) Three of
ten forms had only a month. Mixed answers are normal: the wedding is fixed,
the reception is "likely in February" and the Haldi is undecided.

**There may be two groups.** Paper-form customers tended to find the venue on
Google, phone, and plan a large wedding most of a year ahead. WhatsApp event
customers tended to come from ads with smaller parties a couple of months
away. That compares 10 forms with 240 chats, so check it before relying on it.

## Step by step

### 1. First contact

**Real life.** A call, a walk-in, a WhatsApp message, an ad, a referral or a
planner. Most customers ask about price first. Then they ask for photos, what
is included, whether they can bring their own vendors, how many rooms come with
it, how late music can play and whether their date is free.

**What goes wrong.** Inquiries are scattered across phones and paper. A
returning customer is treated as new.

**In the CRM.** A rep taps **+** from either tab and scans the form or enters
the details. If a phone number is already known, the rep is asked whether it
is the same person and the same event. Source is recorded once: Google,
Walk-in, WhatsApp, Phone call, Instagram, Referral or Other.

### 2. Finding out what they need

**Real life.** Staff usually ask for the date and number of people, then the
budget, then which functions and timings, then indoor or outdoor. (K 567) For a
serious inquiry they fill in the paper form.

**What goes wrong.** Staff want a budget before giving a price, the customer
wants a price before giving a budget, and it stalls. Questions go out one at a
time. Details from a call are forgotten by the next day.

**In the CRM.** Everything is optional except the primary contact's name, a
valid number for each contact, a source, and at least one function. Unknown
answers stay unknown. The rep fills in what they have and comes back later. A
blank budget is normal, not a mistake to chase.

### 3. Site visit

**Real life.** Families often come several times, sometimes with little
notice, and visits often settle the decision. "People come many many times. We
need to make it so that each one is logged because that information is
useful." (D 3503) A visit can come before the quote or after it. (K 197)

**What goes wrong.** Visit times were agreed in chat or by phone and stored
nowhere, so they were missed or mixed up.

**In the CRM.** Reps **schedule** a coming visit or **log** one that happened.
Scheduled visits appear on Today. Each completed visit is numbered and kept in
the history. A visit never changes the stage.

### 4. Quote

**Real life.** The price depends on guests, functions, venues, services and
date. The quote is usually one figure for the whole event, covering spaces,
cleaning, electricity, kitchen, valet, music and often some rooms. Food and
decor are usually arranged separately. GST and a refundable deposit sit
alongside it. Negotiation is expected, and larger reductions go to Rafica.

It reaches the customer as a typed message, a photo of the form, a rate card
or a voice note.

**What goes wrong.** The final figure exists only in a voice note. Revised
figures are written beside the old ones, and nobody can tell which is final.

**In the CRM.** One quote per event, with its own history of revisions. The
rep shares it outside the CRM and marks **Quote sent**, with or without an
amount on file. This is the least finished part of the product. See
[Quotes](quotes.md).

### 5. Thinking it over

**Real life.** This is where business is lost. "Customers may inquire today but
only become ready to book several months later." (K 0) After a quote a customer
can go quiet for days or months. When they are ready, the rep is busy with
others and has nothing to remind them.

**In the CRM.** A reminder is offered as soon as an event is saved. It appears
on that rep's **Today** when it is due. The event keeps every promise, visit
and note, so whoever calls back knows the story. See
[Reminders and Today](reminders-and-today.md).

### 6. Holding the date

**Real life.** The customer is close but has paid nothing. The rep blocks the
date so colleagues check before promising it to anyone else. The product owner
guesses about 80% of these go on to confirm. (D 416)

**What goes wrong.** Holds linger with no end date. Two reps can promise the
same place to different families.

**In the CRM.** The rep taps **Hold date** on a function. A real Preconfirmed
reservation appears in Booking with their name on it, and the event becomes
**Pre-confirmed**. One function can be held while others stay open. If the
customer backs away, **Release hold** frees the date and the event returns to
its earlier stage. Holds do not expire by themselves.

### 7. Confirmed

**Real life.** The customer pays an advance, which the team calls a token, to
secure the date. The balance and the refundable deposit follow.

**In the CRM.** Nothing to do. When Booking confirms any function, the event
becomes **Confirmed** and shows how many functions are covered, such as "1 of 3
confirmed". Reminders stay open for the rest. Payments stay in Booking.

### 8. The event, and after

**Real life.** Vendor access, check-in times, parking, wet-weather plans, the
deposit refund and sometimes a letter from the venue. All of it happens in chat
and on the phone.

**In the CRM.** Outside its job today. Operations and Booking own it.

### 9. Lost, and sometimes back again

**Real life.** The date is taken, the price is too high, they chose somewhere
else, the event is cancelled, or they stop replying. The form used to be torn
up. Some of these customers come back.

**In the CRM.** The rep picks a reason. No response is kept separate from a
customer saying no. The event leaves the daily list but can be found by search
and reopened with its whole history.

## A worked example

This customer is invented.

1. **Meera** phones after finding Blue House on Google. She is planning her
   wedding for 14 February. The reception will be "sometime in February" and
   she has not decided on a Haldi. Yasmin enters it as one event with three
   functions: an exact date, a month and Not decided.
2. Yasmin saves. The reminder sheet opens. She types "Call Meera about guest
   numbers" for Friday at 3 pm.
3. On Friday it is on Yasmin's Today. She calls, ticks it off and adds Meera's
   brother Rohan, who is arranging the food.
4. Meera and her parents visit on Sunday. Yasmin logs the visit. They return
   the next week and she logs a second.
5. Yasmin sends a price on WhatsApp, enters it as the event quote and chooses
   **Quote sent**.
6. Meera says her family has agreed but wants to pay after the weekend. Yasmin
   taps **Hold date** on the wedding. The event becomes **Pre-confirmed**, "1 of
   3 dates held". The other two functions have no Hold button, because they
   have no date.
7. Tejas opens another family's event for the same day and sees that Yasmin is
   holding it. He asks her before promising anything.
8. Meera pays. Yasmin confirms the reservation in Booking. The event reads
   **Confirmed**, "1 of 3 confirmed", and the reminder about the reception date
   is still there.

## Events are not stays

Overnight stays are a separate, faster business. They bring far more chats,
rarely involve a visit and have never used the paper form. A stay that is part
of a wedding belongs to that event. A stay on its own does not belong in the
CRM. **Decided** (D 403)

Photo shoots, planners asking on behalf of clients, and villas owned by others
also came up in the chats. Nobody has decided whether the CRM should treat
them differently.
