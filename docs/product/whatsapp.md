# WhatsApp

**Staff keep using WhatsApp. The CRM remembers what was agreed.**

"I don't think that we want people to stop using WhatsApp because that's what
they're going to use to communicate by default." (D 730)

## What exists today

A demo with made-up messages that runs only on a developer's machine. Normal
and production builds contain none of it. No WhatsApp account is connected. The
product owner chose this: "you can just do the mock UI part and deprioritize
that for now because we haven't set that up." (D 6232)

## What is planned

On Event details, tapping a contact opens that person's messages, read-only.
Each contact also shows when the team last contacted them. (D 4717)

- **History belongs to a person**, not an event. One wedding may have three
  separate chats.
- **Read-only.** "I don't think the user needs to be able to send messages but I
  do think we should show the message history." (D 4818)
- **Last contacted** counts only messages the team sent. A reply doesn't move it,
  because the question is "when did we last reach out?" **Default**
- **A shared number is flagged.** The CRM doesn't guess which relative wrote.
- **Missing access and an empty chat look different.**

The product owner cares about this information: "there's important context about
when the last time we contacted the user was. That's really important, right?"
And they want it "as automatic as possible". (D 4711)

## What was turned down

| Idea | Why |
| --- | --- |
| A shared inbox tab | It would ask people to leave WhatsApp |
| Replying from the CRM | Tried in a design, then corrected within minutes |
| AI summaries of conversations | "I don't like the progress update summary things" |
| Creating an event from every new chat | Kommo did this and buried real leads |
| Templates and bulk messages | Beyond the essentials |

## Why chats do not create events

When Kommo was connected, every chat became a lead. Vendors, staff, family,
silent ad clicks and stay guests all sat beside event customers, and nobody
sorted them. Meanwhile nine of ten real event customers on paper had no chat at
all. See [why we built our own](why-we-built-our-own.md).

## Before connecting it for real

- Find out which messages can actually be read from the existing numbers,
  including ones staff send from their phones (BH-27).
- Settle how many business numbers there are and who uses each. It is not known.
- One phone also holds private conversations. Those must never be imported.
- **Do not advise anyone to delete a WhatsApp account, uninstall the app or move
  a number** until the exact consequences are known. This warning came with the
  very first brief. (K 0)
- Decide whether phone calls and visits should count towards last contacted.
  Many customers only phone.
