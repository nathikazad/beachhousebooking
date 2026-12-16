# Shared CRM mobile controls

Import from `@/components/crm/ui` in the Pages Router app. Render one `CrmRoot` around the CRM. BH-1 supplies the staff access boundary, routes, manifest, cache scope and a viewport with `viewport-fit=cover`. Mount outside Booking's container and protected layout. Keep cross-route actions and their feedback in the app shell when they need to survive navigation. The controls do not authorize, fetch, store or submit records on their own.

## Run locally

From the repository root with Node 24, npm and Docker, run `node scripts/worktree.mjs setup` on a fresh checkout (T3 normally runs this). Run `node spa/dev/crm-ui/gallery.mjs` and open the exact printed loopback URL. Ctrl+C stops it. Restart it after source changes.

The gallery URL also accepts a query string, for example `/?check=1`. The script builds the examples with Vite in memory and serves only those files on a free local port. It includes the app's global CSS to expose style conflicts. It has no sign-in, app route, service worker, backend or storage. Use synthetic inputs only. Reload returns to the example menu.

- **Intake**, **Empty** and **Invalid** demonstrate B1. Enter a name and ten synthetic digits, select a channel, then continue through abbreviated function, budget and review examples. The digit count demonstrates a UI state. It is insufficient validation for a real contact.
- **Saved event** and **Long record** show Events 04 and the scrollable budget section. Switch tabs, edit notes and cancel. Try **Save failure**, edit, tap Done, retry and Undo within five seconds. The example simulates a response and discards changes on reload.
- **Navigation** shows Today and Events. Tap + on either to see the choice sheet. The scan and add-contact flows belong to later issues.

Run `node scripts/worktree.mjs check` for lifecycle tests, Vitest (including `controls.test.tsx` and `examples.test.tsx`), TypeScript and lint for both src and dev. Run `node scripts/worktree.mjs build` for the Next build. Check that no gallery text appears in the static chunks and no gallery route appears in the pages manifest or service worker. To check Booking, use `node scripts/worktree.mjs dev`, the printed local login and the synthetic account from the root README. Stop your own Dev using `node scripts/worktree.mjs stop`.

## Paper mapping

Use the [light library](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa3) with [mobile journeys](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2). The file has no named tokens. The root in `ui.module.css` groups related component values by role. Inter comes from a local variable font package. OS bars and frame corners belong to the phone.

| Paper | Export and contract |
| --- | --- |
| MobileFrame, Header, ManualStep | `CrmRoot`, `MobileLayout` with header and bottom slots and a ref to the scroll container, `Header` with optional titleRef, onBack and actions, `StepProgress` with one-based current and total |
| EventNav, NavigationIcon | `BottomNav` with active today or events, onNavigate and onAdd. The current tab uses a solid glyph. |
| EventTabs | `Tabs` takes a label, stable item keys, labels and panels, a selected value and onChange. Place Tabs directly inside MobileLayout for independent panel scrolling. Panels stay mounted to preserve position. Gate subscriptions and reads on the selected key. |
| Glyph, Choice | `IconButton` requires a label. `ChoiceCard` receives title, description, icon and onClick. |
| Button, TextAction | `Button` supports primary, secondary and danger tones, disabled and pending. `TextAction` is an inline button. Both default to type button. |
| EventInput, NotesField, FieldLabel, FormHint | `TextField` (including native date, time and tel types), `SelectField`, `TextAreaField`, `FormHint`. Labels persist. Use flagged for uncertainty, error for invalid input. Pickers follow device locale. |
| Segment, VenueChoice | `SegmentedControl` takes a nullable key and radio options. Set the value to null to clear. `CheckboxTile` represents one independent selection. |
| Avatar, EventPerson, Contact | `Avatar`, `PersonRow` with initials, name, detail, optional caption and action |
| ReviewBlock, ReviewLine | `ReviewSection` with optional action, `ReviewRow` with label, value and optional flagged state. Supply explicit display text for unknowns. |
| EventFilterSheet, DeleteFunctionSheet | `BottomSheet` supplies the modal, title, close action and footer slot. Escape and backdrop request dismissal unless pending. Disable your own actions while busy. |
| Toast | Keep `Toast` mounted with null message until needed. Supply message and optional action. The feature owns timing and any undo operation. A persistent change requires a server-confirmed restore, even if the example only resets local state. |

## Composition

```tsx
import { CrmRoot, MobileLayout, Header, BottomNav, type Destination } from "@/components/crm/ui";

function Workspace({ tab, navigate, add }: {
  tab: Destination;
  navigate: (next: Destination) => void;
  add: () => void;
}) {
  return (
    <CrmRoot>
      <MobileLayout
        header={<Header title={tab === "today" ? "Today" : "Events"} />}
        bottom={<BottomNav active={tab} onNavigate={navigate} onAdd={add} />}
      >
        {/* Feature content */}
      </MobileLayout>
    </CrmRoot>
  );
}
```

For forms and records see `spa/dev/crm-ui/examples.tsx`. Compose an action into a section and pass a controlled field to a sheet. Use the layout ref and titleRef to reset scroll and announce a new intake step without remounting the whole form. Keep drafts, validation, dates, money, masking and save results in the caller. Preserve empty strings and distinguish unknown, zero, No and Unsure. A pending button prevents taps while busy. Features still guard form submission, retries and server writes.

Extend a feature locally first. Add an export and interaction test here when two consumers need the same change. Sections 13–16 illustrate larger patterns. BH-2/3 own intake, review and saved records, BH-4–6 search and contacts, BH-7–11 functions, stays and pricing, BH-12–16 timelines, Today, visits and filters, BH-18–20 quote outcomes, BH-23–25 scanning and BH-29 mock chats. Legacy tabs are excluded.

## Visual and interaction checks

Compare Intake and Saved event to B1 and Events 04 at 390×844, then 320×568. Expect 20px side insets, 66px fields, 46px primary buttons and at least 44px touch areas. Inline and segment targets are taller than Paper. Check long names, INR values, errors, focus rings, native radio arrows, tab arrows/Home/End, sheet focus return and reduced motion. Simulate safe areas with the root's `--crm-safe-top` and `--crm-safe-bottom` variables. Check real keyboards separately from resized browser viewports.

To prove sharing, change only `--crm-heading` in `ui.module.css` from 18px to 20px, restart the gallery and inspect both detail headings. Both should compute to 20px, while Booking has no such variable. Restore the token to 18px, restart and check both again.

### Native date and time regression check

Use `DateTimeRow` around a date/time pair. Nest a second row for Start and End
when both belong to a single date. Each native control keeps its own label,
value, picker and validation as the row wraps.

In a signed-in synthetic local CRM, run the contents of
[check-form-layout.js](../../../../dev/crm-ui/check-form-layout.js) as one
browser expression on Primary contact, Add function, Overnight stay and Plan
follow-up. Repeat on review and saved editing, Reopen and Schedule a visit.
Use 320×568, 390×844, 390×320 and desktop. Enter both times before tabbing out.
The check measures the current form at normal, 150% and 200% text, restores
inline styles and throws for undersized native editors, split radio words,
small radio targets or horizontal overflow. Confirm visually that the hour,
minutes, day period and year remain visible after Tab. Native editor internals
are not exposed to the script. This simulation does not test a physical keyboard.
