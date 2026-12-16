---
name: frontend-architecture
description: Design or review the structure of a React feature in this Next.js Pages Router app. Use for state ownership, component composition, data fetching, cache invalidation and shared phone and desktop behavior.
---

# Frontend architecture

Apply the relevant [architecture principles](../../../docs/architecture/principles.md) to the requested scope.

Trace one user action through the component tree, request, saved result and
next render. Decide where each piece of state lives and which event changes it.
In a review, describe the failing or unnecessarily difficult path without editing.

## Decide who owns state

- Keep shareable navigation and filters in the URL where the route supports them. Parse once. Define what Back, reload and clearing filters do. Avoid two effects that continuously copy URL and component state into each other.
- Keep an unsaved draft with its editing session. State when a new booking ID resets it and when a background refresh must preserve it. Derive display values from the draft or saved record. A submitted draft is pending until the server confirms the result.
- Keep remote reads, cache keys, invalidation and offline recovery aligned. Trace [client requests](../../../spa/src/utils/serverCommunicator.ts), the [list cache](../../../spa/src/utils/lib/bookingListCache.ts) and [offline storage](../../../spa/src/utils/lib/offlineBookingStore.ts) as applicable. Account for a late response, user switch and a save followed by Back.
- Reuse [domain rules](../domain-modeling/SKILL.md) for amounts, status and occupancy. Keep authorization on the server and in database policies even when controls are hidden.

## Choose component boundaries

Check the pinned [React and Next versions](../../../spa/package.json). Work
with the Pages Router. Follow the actual [page](../../../spa/src/pages/protected/logs/index.tsx)
and [layout](../../../spa/src/layouts/ProtectedLayout.tsx). A CSS-hidden phone
or desktop tree can still mount, fetch and subscribe. Look for competing
requests, duplicate listeners and mismatched filters across variants.

Share a hook or pure selector when it lets both layouts implement the same
decision once. Keep presentation separate where interaction differs. Place
shared form or filter state at the closest owner that must preserve it.
Prefer explicit variants or composable children when flags permit impossible
combinations. Keep a simple one-off component local.

Before recommending a split, name the next realistic change, the modules it
touches today and what the split would simplify. Reject extra layers that
only move code. Use [frontend-quality](../frontend-quality/SKILL.md) for
implementation details inside those boundaries.
