# Architecture and code quality

**Make the safe change easy to find and hard to get wrong.** Keep the number
of concepts a developer needs to understand small. A booking rule should have
one obvious home even when several screens, reports and integrations use it.

These are design and review criteria. Existing code can fall short of them.
Apply them to the feature in scope. A small fix needn't reorganize the app.

## Who decides?

1. **Name the owner.** For each important fact, name the module that decides
   it and the operation allowed to change it. A CRM follow-up can reference
   a booking. Changing a follow-up alone should never reserve a property.
2. **Keep decisions independent of tools.** Given the same stay and dates,
   [occupancy](../../spa/src/utils/lib/occupancy.ts) should yield the same
   answer without React, HTTP, Postgres or Google Calendar. Pass in time and
   other changing inputs when they affect a decision.
3. **Distinguish values that are dangerous to confuse.** A booking ID and
   a client link serve different audiences. Make a payment distinct from
   a refundable deposit. Parse and validate outside data once at entry.
   Use a union or a stronger type when it rules out a real mistake.
4. **Centralize transitions.** Trace a Quotation becoming Preconfirmed.
   The server must check eligibility and occupancy even if the form already
   did. Make impossible transitions hard to express. Simple edits can stay simple.
5. **Give each operation one readable path.** Follow the [API](../../spa/src/pages/api/booking.ts)
   through [booking operations](../../spa/src/utils/lib/booking.ts) to the
   write and its effects. A reader should be able to see what happens on
   success, rejection and partial failure without hunting through listeners.

## What crosses a boundary?

6. **Translate at the edge.** Keep calendar provider payloads in the
   [calendar integration](../../spa/src/utils/lib/calendar/) and database
   shapes near queries. Pass the smallest business values callers need.
7. **Add persistence abstractions selectively.** A transaction that protects
   a booking and its related rows deserves a named operation. A report can
   use a focused query. A generic wrapper around every table obscures both.
8. **Protect writes and tailor reads.** Route sensitive changes through
   their owner. Lists, history views and offline caches can optimize reads.
   Check access on each path, including Supabase policies and public client
   links. Never treat the last rendered amount as financial authority.

## What happens twice, simultaneously or halfway?

9. **Make retries safe.** After a timeout, the same payment can arrive
   again. Identify the logical operation and where duplicates are rejected.
   Two genuine equal payments must still be possible.
10. **Choose a concurrency strategy.** Walk through two staff members
    confirming overlapping stays at once. Identify the atomic check, lock,
    version or constraint that resolves the conflict. Inspect applied SQL.
   In this repo the [overlap constraint](../../supabase/pending_migrations/booking_occupancies_no_overlap.sql)
   lives under `pending_migrations/`. Check the [applied migrations](../../supabase/migrations/)
   before assuming a database enforces it.
11. **Commit related facts together.** Keep the booking, its occupied dates
    and associated financial changes consistent on failure. One operation
    owns the transaction. A helper must not independently commit the caller's work.
12. **Preserve financial evidence.** Show how charges, tax, payments and
    corrections reconcile. Prefer durable, auditable entries for new money
    flows. For example, ₹10,000 of charges plus ₹1,800 tax less ₹4,000 paid
    leaves ₹7,800 due. A security deposit is separate. Verify against
    [financial rules](../../spa/src/utils/lib/financials.ts).
13. **Expose effects.** A calculation should never send a message or write
    a row. Name the point at which work becomes durable and what the user
    sees if a subsequent [calendar sync](../../spa/src/utils/lib/calendar/calendarBackgroundSync.ts) fails.
14. **Use asynchronous work deliberately.** Keep decisions needed for a
    successful response together. Move independent work off the request
    path only when its retry, ordering and failure behavior are clear.

## How easy is the next change?

15. **Enforce costly mistakes close to their source.** Use the smallest
    type, test or database constraint that prevents a known failure.
    Prefer an overlapping-stays test to a rule about file names.
16. **Keep related knowledge together.** Name files and functions after
    the decision or operation. A revised availability rule should have a
    single edit point and focused tests. Follow the common path top to bottom.
17. **Count concepts, not lines.** A flag for every combination of screen,
    status and role gets hard to reason about. Prefer an explicit variant
    or a small composed control. Extract shared behavior when callers must
    change together. Similar-looking markup alone is weak evidence.
18. **Allow a justified exception.** State what the usual boundary costs,
    why this case differs and how the important rule stays protected.
    Repeated exceptions are evidence to reconsider the boundary.
19. **Match rigor to consequences.** Demand strong evidence for money,
    inventory, guest privacy, permissions and migrations. For a display
    label, prefer a direct edit. Judge risk by the outcome of a mistake.
20. **Make parallel work predictable.** Keep interfaces small, inputs
    explicit and tests independent of other worktrees. A second feature
    thread should be able to rely on a contract and its tests without
    reconstructing the first thread's conversation.
21. **Challenge each proposed layer.** What mistake would it prevent?
    How likely is it? What would it cost? Which concepts would a maintainer
    need to learn or forget? Could a simpler change give the same protection?

## Applying this to React

Own each URL filter, unsaved draft and server result in one place. Keep
display-only values derived. Phone and desktop layouts can differ while
sharing selection, eligibility and validation rules. Verify that switching
layout or returning from details preserves the right booking and never
exposes a previous user's cached data. Keep feedback immediate and usable
with a keyboard, touch or reduced motion.

For example, a change to the meaning of “this month” belongs in the
[date filter rules](../../spa/src/utils/lib/bookingListFilters.ts). Trace
the same date bounds through [phone logs](../../spa/src/components/ListLogs.tsx),
[desktop logs](../../spa/src/components/desktop/ListLogs.desktop.tsx) and
the [list cache](../../spa/src/utils/lib/bookingListCache.ts). Test an Indian
midnight that falls on the previous UTC date. A different arrangement of
controls is fine. Returning different stays for the same filter needs an
explicit product reason.

Use [domain modeling](../../.agents/skills/domain-modeling/SKILL.md),
[frontend architecture](../../.agents/skills/frontend-architecture/SKILL.md)
and [frontend quality](../../.agents/skills/frontend-quality/SKILL.md)
for examples. In a review, cite the principle and show a concrete failure
or maintenance cost. A preference alone is insufficient.
