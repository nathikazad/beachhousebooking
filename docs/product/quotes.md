# Quotes

**This area is still open.** The product owner's last design request was: "The
final thing we need to do is figure out the quotes. I don't think it was deeply
thought about. I want to review what the current product feature set is."
(D 9036) The review was done. The question that came out of it has not been
answered, so read [what is missing](#what-is-missing) before building here.

## What a quote is today

One quote covers the whole event, however many functions it has. **Decided**
(D 7636)

| Field | Notes |
| --- | --- |
| Quoted amount | In rupees. Blank means not quoted. Zero is a real price |
| GST | Not discussed, Plus GST, 18% GST extra, GST included, No GST |
| What's included | Free text |
| Refundable deposit quoted | An amount only |
| Staff note | Private, attached to that revision |

The **customer's budget** is separate. It is what they hope to spend, and is
often unknown.

Payments are not here. Booking records them.

## How it works

1. Typing an amount opens **Quote details**. Tapping a saved amount edits it.
2. Saving a change keeps the previous version in Quote history.
3. The rep shares the price outside the CRM. The CRM sends nothing.
4. The rep can record exactly what was sent. That keeps the terms and time in
   Progress updates, even if the quote changes later.
5. Separately, the rep chooses the **Quote sent** stage. It needs no amount.

Steps 4 and 5 used to be one. The product owner found the link between saving a
quote and marking it sent "a bit confusing" (D 8913), so stage became a plain
choice.

**Changing a price never changes the stage or sends anything.** **Default**

## What was tried and removed

| Removed | Why |
| --- | --- |
| Several quote options on one event | "We don't need to support multiple quotes." (D 7636) Some paper forms do show alternatives, so a rep describes them in What's included or Notes |
| Optional extras with prices | "Not something we need" (L 1870) |
| Refundable deposit terms, other terms | Same. The deposit amount stays |
| Payment stages: deposit paid, paid in full | Booking already handles payment (D 416) |

Events created before this change could hold several offers with none marked as
current. The app does not guess. It shows the history and asks staff to confirm
the price. **Default**

The old database columns still exist so browser tabs opened before the change
keep working. Removing them is a separate, later step.

## Rules worth keeping

- An estimate is not an agreement. Neither is a quote that was sent.
- A price that was crossed out or revised on paper is left blank for a person
  to decide.
- Blank, zero and unknown are different.
- Never add GST, extras or deposit to the amount automatically.
- A lost event keeps the offer as it was when it was lost.

## What is missing

The review concluded that the CRM **stores** a quote well but does not help
anyone **make** or **share** one: "we're treating quotes primarily as data
entry, even though quoting is one of the most important sales activities."
(D 9042, an agent's assessment)

| Job | Today |
| --- | --- |
| Understand the customer's budget | Handled |
| Prepare a quote quickly | Not helped |
| Share it professionally | Not helped |
| Negotiate and revise without losing context | Handled |
| Know exactly what was last offered and agreed | Partly |

The last row has two problems. Quote history and sent quotes are kept in
different places. And because Quote sent needs no record, an event can say
Quote sent when nobody knows what was offered.

What we know about real quoting from forms and chats:

- Figures are worked out by hand on the paper form.
- One total usually covers a bundle of spaces and services.
- It goes out as a typed message, a photo, a rate card or a voice note, often
  two of these at once.
- Several rounds are normal, and the final figure is easy to lose.

**The unanswered question:** how does the team prepare and send quotes today, and
which part slows them down or loses business? A typed message, a standard PDF,
a rate card and individual negotiation each lead somewhere different.

Nobody has asked for PDFs, itemised pricing, automatic calculation, formatted
WhatsApp messages or customer acceptance. They were listed as gaps, not as a
plan.
