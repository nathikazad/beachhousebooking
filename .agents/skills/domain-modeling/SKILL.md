---
name: domain-modeling
description: Design or review booking and CRM concepts, state transitions, ownership and transaction boundaries. Use when a change introduces a business rule, redefines a term, or duplicates a decision across UI, API and database code.
---

# Model the business decision

Apply the relevant [architecture principles](../../../docs/architecture/principles.md) to the requested scope.

Start with one concrete scenario from the request. Identify who acts, the
record being changed, its stable identity, the old and new states and what
must remain true. Separate confirmed requirements from observations about
today's code and open questions. In a review, return findings only.

## Find the owner

Follow a real write and the reads that must reflect it. Start with these
examples and check the current branch before relying on them.

| Decision | Where to look | Counterexample to try |
| --- | --- | --- |
| Which dates are blocked? | [Occupancy rules](../../../spa/src/utils/lib/occupancy.ts) and [database checks](../../../supabase/tests/database/) | Promote a Quotation to Preconfirmed. Check a conflicting stay, an adjacent stay and an edit of the same booking. |
| What is owed? | [Financial rules](../../../spa/src/utils/lib/financials.ts) and [persistence](../../../spa/src/utils/lib/financialPersistence.ts) | Record a partial payment alongside a refundable deposit. Verify each amount independently after reload. |
| Who can change or read a booking? | [API handler](../../../spa/src/pages/api/booking.ts), [booking operations](../../../spa/src/utils/lib/booking.ts) and [database policies](../../../supabase/migrations/) | Compare staff reads, client links and direct Supabase reads. Check which fields each can see. |
| What happens after a save? | [Database writes](../../../spa/src/utils/lib/db.ts), [calendar integration](../../../spa/src/utils/lib/calendar/) and [client requests](../../../spa/src/utils/serverCommunicator.ts) | Let the save succeed and calendar sync fail. Trace what repeats on retry. |

For new CRM terms, ask what identifies the person versus a particular inquiry
or stay. Could two people share a phone, or one person have two open inquiries?
Use the answers to choose relationships and constraints. Keep unresolved
business choices explicit. Avoid inventing a CRM policy from a sample record.

## Organize the code

- Give each important rule one authoritative owner. Group related operations by the decision they protect. UI, exports and API responses may each need a different view of that decision.
- Keep calculations and permitted transitions testable without React, HTTP or a database. Parse untrusted input at the boundary. Encode mutually exclusive states in types when that removes invalid combinations. Enforce durable rules at the write boundary.
- Keep route handlers focused on access, input and response mapping. Coordinate the operation in one place. Identify what must commit together, what serializes conflicting writes and what can safely retry. A prior availability read alone cannot guarantee two writers won't overlap.
- Separate external effects from durable state changes. Specify what survives failure, how retries avoid duplicate work and how stale read models recover.
- Apply the most rigor to money, inventory, permissions and destructive changes. For a proposed abstraction name the concrete failure it prevents or the duplicated rule it removes. A simple display label rarely needs another layer.

When designing, describe the owner, allowed transition, rejected case and
smallest test that distinguishes them. When reviewing, point to competing
owners or a specific change that can leave state inconsistent. A different
folder layout alone is no finding.
