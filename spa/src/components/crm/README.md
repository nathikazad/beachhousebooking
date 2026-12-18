# CRM entry and access

Pages under `src/pages/crm` receive one `CrmRoot` and the staff gate in
`_app.tsx`. Use `useCrmSession()` from `@/components/crm/session` for
`{ client, staff, signOut, recheck }`. Use `staff.id` for assignment and
`listActiveStaff(client)` for choices. Keep private reads inside the gate.
Use `listVersion` to refresh lists on a verified return to the app. A temporary
verification failure suspends private screens in memory until the same staff
member is verified again. Sign-out, denial and user changes discard them.
Use the shared [UI](ui/README.md) and keep unsaved drafts inside the keyed
staff tree. Never put a customer, phone, notes or a token into the URL.

- Today lives at `/crm`, Events at `/crm/events` and one event at
  `/crm/event?id=<uuid>`. Inside CRM use Next links.
- Production serves CRM from `bluehouse-crm.vercel.app` and Booking from
  `beachhousebooking-hr.vercel.app`, so an installed app never captures the
  other's links. [vercel.json](../../../../vercel.json) routes by host: `/` on the
  CRM host opens `/crm`, other paths there go to Booking, and `/crm` on Booking
  goes to CRM. Local dev and previews serve both from one origin. Link to the
  other app with `appUrl()` from [crm-path.js](../../../crm-path.js) in a new tab.
  `_app.tsx` leaves for the owning app's address when Next's in-app navigation
  (a stray link or Back over old history) reaches the other app's page.
- Enter details opens `/crm/new`. Intake keeps its draft inside the staff gate.
  Submit the same command on an uncertain retry. A confirmed save opens Event details.
  A fresh creation offers one optional reminder in the signed-in staff tree.
  Scanning, filters, full record and follow-up actions have separate owners.
- Use the CRM client for RLS reads. Pass its current access token as a bearer
  to same-origin POST commands. Server operations such as `editNotes` verify
  the actor and membership again. Call `recheck()` on denied access.
  Read [the contracts](../../../../docs/architecture/crm-data-model.md).
- Auth and approval differ. Production onboarding assumes a person already
  authorized to access **and mutate Booking**. A new Supabase Auth account
  also receives existing Booking rights. Do not provision CRM-only users
  without first resolving that policy separately. Explicitly approve the
  verified Auth UUID in CRM. Thejas/Tejas and Yasmeen/Yasmin are display
  spellings only. Never infer membership, ownership or a unique person from them.
- CRM uses a distinct Auth storage key. CRM logout clears the CRM key immediately
  and requests local revocation. If offline, remote revocation cannot be
  guaranteed. Previously issued JWTs may work for reads until expiry while
  membership remains active. Booking retains its existing global logout, which can invalidate
  other sessions of the same Auth account. In production each app has its own
  origin, storage and worker; locally they share one. CRM does not store offline records.

## Reproduce locally

Run `node scripts/worktree.mjs dev --pwa` from the repo root after Setup.
Use the printed loopback origin and [synthetic accounts](../../../../supabase/README.md#crm-development).
This performs a local production-mode build and starts it with the worktree
database. Ordinary Dev disables PWA and ordinary Build disables database
access. Stop this server before rebuilding. Use a fresh profile for Dev so a
previous production worker cannot serve old assets.

Open Booking first, then CRM, and repeat in reverse order in a fresh profile.
Inspect the one manifest per document and the controllers at `/` and `/crm`.
CRM has its own network-only worker. Inspect Cache Storage after reading an
event and signing out. Expect no CRM documents, CRM route scripts, API or
data responses. The worker guards the first load from a pre-upgrade Booking
worker. Keep the root registration and Booking caches intact. Use a physical
phone to check OS installation and link capture with overlapping scopes.

`node scripts/crm-db.mjs test` checks both directions of cross-owner editing
on disposable fixtures. Run `node scripts/worktree.mjs check` and
`node scripts/worktree.mjs build` separately. Stop only your server with
`node scripts/worktree.mjs stop`.

## Read-only WhatsApp demo

From this checkout, stop its Dev server first. After normal Setup run
`node scripts/worktree.mjs dev --whatsapp` and open `/crm` at the printed
loopback origin. Sign in with either approved [local CRM account](../../../../supabase/README.md#crm-development).
In **Events**, open February 2027 or search for the wedding by name.

- **Meera Iyer** has six recent messages and two earlier pages. The team's
  last message was at 4:30 pm IST on 15 December 2026. The following morning's
  replies don't change that time. Rohan has a separate thread and Nisha has none.
- **Asha Rao** shares a fictional number with Leela. Asha has partial history
  across two business lines. Leela has a stale snapshot after a simulated
  sync failure. Dev Anand has incoming messages only, with no outbound visibility.

Tap a contact to read. Back or Escape returns to the row. Inspect the separate
phone links without dialing. No WhatsApp connection, import or sending is involved.

Open Meera’s history at 320×568 and press PageDown with the heading focused.
Back and the latest message should stay visible. Run
[check-chat-scroll.js](../../../dev/crm-ui/check-chat-scroll.js) as a single
T3 `preview_evaluate` expression. It checks native overflow, both earlier
pages and the reading position, leaving all 14 messages loaded. Repeat on a
fresh open at 390×844, 390×320 and desktop. Resize at the latest message
and while reading earlier ones. Tab into Messages to use Home, End and Page Up.

The flag creates the two local sample events once. They remain editable in
this worktree. Restarting without the flag keeps the events and removes the
mock history. Only the original event, membership, person, name and phone
together match a fixture. Editing an identity can therefore hide its example.
The callback for staff access changes is the standard CRM recheck on focus.
Only synthetic examples belong in this demo. Their text is bundled into the
opted-in local UI and has no confidentiality guarantees outside the UI.

For an installable local preview, use `node scripts/worktree.mjs dev --pwa --whatsapp`.
That opt-in build includes the synthetic demo in this worktree’s local Next.js
output. A normal `node scripts/worktree.mjs build` rebuilds without it.
Offline mode cannot be combined with either option.
