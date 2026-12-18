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

When a sheet changes steps, the feature can focus an instruction with `tabIndex={-1}` and `data-sheet-instruction`. The sheet keeps that instruction clear of sticky actions marked `data-sheet-actions`, including when text is enlarged.

Extend a feature locally first. Add an export and interaction test here when two consumers need the same change. Sections 13–16 illustrate larger patterns. BH-2/3 own intake, review and saved records, BH-4–6 search and contacts, BH-7–11 functions, services and pricing, BH-12–16 timelines, Today, visits and filters, BH-18–20 quote outcomes, BH-23–25 scanning and BH-29 mock chats. Legacy tabs are excluded.

## Visual and interaction checks

Compare Intake and Saved event to B1 and Events 04 at 390×844, then 320×568. Expect 20px side insets, 66px fields, 46px primary buttons and at least 44px touch areas. Inline and segment targets are taller than Paper. Check long names, INR values, errors, focus rings, native radio arrows, tab arrows/Home/End, sheet focus return and reduced motion. Simulate safe areas with the root's `--crm-safe-top` and `--crm-safe-bottom` variables. Check real keyboards separately from resized browser viewports.

To prove sharing, change only `--crm-heading` in `ui.module.css` from 18px to 20px, restart the gallery and inspect both detail headings. Both should compute to 20px, while Booking has no such variable. Restore the token to 18px, restart and check both again.

### Back and Forward in date and filter sheets

The function date picker and Events filters use `useDirectSheetBack` alongside
their route guards. It adds a temporary entry on direct visits and reloads
only when it can preserve Forward. Keep an existing Forward destination
intact. On browsers without the Navigation API, leave an existing history
stack alone too. When no temporary entry is safe, Back to a different
document may leave the page. Keep this guard local to sheets tested for it.

### Native date and time regression check

Use `DateTimeRow` around a date/time pair. A function has one Date button
that opens `FunctionDatePicker`. Only exact dates show the native Start and
End fields in their own wrapping row. Month only and Not decided leave the
Date button at full width. Visits and reminders keep their own controls.

Sign in to this worktree’s local CRM with a [synthetic CRM account](../../../../../supabase/README.md#crm-development).
At 320×568, 390×844, 390×320 and desktop, open each form below and wait for it
to load. Fill the dates and times, including both times on each function.
Tab out of the last field and close any picker. In T3, pass the entire contents
of [check-form-layout.js](../../../../dev/crm-ui/check-form-layout.js) as the
`expression` in one `preview_evaluate` call on that tab with `awaitPromise: true`.
Repeat for each form and viewport. The script reads the heading of the active
dialog or intake screen. Leave the editor open during the check.

| Where to run | Date/time inputs | Radio options |
| --- | --- | --- |
| Primary contact or Event contacts at `/crm/new` | 1 | 4 |
| Add function, then Edit function from review and a saved event | Date button plus 2 times for an exact day, otherwise no times | 15 across five services |
| Function date sheet within either editor | Calendar, month grid or Not decided | 3 date statuses |
| New reminder or Edit reminder | Inline calendar and time wheel | 0 |
| Reopen inquiry? or Reopen event | 2 | 7 |
| Site visits → Schedule a visit | 2 | 0 |
| Edit inquiry details on a saved event | 1 | 0 |

Success returns `width`, `height`, `inputs` and `radios`. At each scale the
script checks for missing or hidden fields and options, undersized native
editors, radio or calendar targets smaller than 44×44px, split words or calendar days and horizontal
overflow. A transparent radio still needs a visible label and a measurable
target. Failures include the scale and the affected control or container.

The first pass uses the page’s own styles and checks for at least 16px text
in native editors. The next two passes temporarily multiply computed font
sizes and numeric line heights by 1.5 and 2 using inline styles, then restore
the original styles. The 24px and 32px minimums check that the simulation
took effect. This only simulates enlarged text. Test system text settings,
browser zoom and physical keyboards separately. After Tab, visually confirm
the hour, minutes, day period and year remain visible. The script cannot
inspect individual segments inside native editors.

In the function editor, try all three modes with the date sheet open.
Check that Escape and Back discard changes and restore focus. With an exact
date selected, press Shift+Tab from the first venue back through End, Start
and Date. Check that each label stays inside the viewport and the focused
editor stays above the action buttons. Repeat at 320×360 with doubled text.
