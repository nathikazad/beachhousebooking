# Paper intake originals

The intake editing session owns `usePhotos(session)`. Mount `IntakeCamera`
while scanning and keep the hook mounted through manual entry and review.
Use `PhotoStatus` to return to the photos without replacing the form. Check
`present.length` before save. Only `selection` means the whole set is ready
to attach. Offer retry for a temporary failure. If the server rejects the
image, drop its bytes and offer replacement, a previous photo if available,
or discard. Keeping just the valid side retires the draft and uploads that
side again. This avoids a rejected save if the server stored another page
but its upload acknowledgement was lost. Keep the last accepted original
available to restore until a replacement succeeds or staff discard it.
Pass the exact selection as `CreateEvent.photos`.
Keep the whole submitted command unchanged during a save retry.

A page is a front or back JPEG, PNG or WebP up to 4 MiB and 50 million
pixels. Camera capture encodes the full frame as JPEG. Selected files retain
the original bytes, including metadata. The server decodes a small thumbnail
for Event details. Neither file names nor image bytes go in URLs, history,
browser storage or the event list. Temporary blob URLs last only while the
corresponding preview is mounted. A browser preview failure has no effect
on the upload or which originals can be saved.

## Server access

All database operations run inside verified staff transactions. Uploads
check the draft before decoding, then check staff and draft access again
under lock before writing. No connection is held during decoding.
The server allocates one private form UUID on the first upload.
Higher per-side versions supersede earlier versions.
Only the creator may read or change an unattached form. The local stack has
no object storage service, so the private tables hold the original bytes.
This makes discard and save atomic. Account for image sizes in database
backups. Keep those backups private.

- Use `readOriginal(db, selection.draft_id, side)` for a selected page and
  compare the returned version with `selection[side]` before using the bytes.
  Read both pages inside the same staff operation. Only the explicit
  [form reading](SCAN.md) operation may pass transformed copies to a configured
  reader. Keep the originals private.
- Call `attachPhotos(db, event.photos, saved)` immediately after saving the
  event in the same transaction. The create or update operation owns the
  event lock, revision and request fingerprint. Attachment checks the exact
  page set, records the actor and adds one history entry without photo IDs.
  Identical replays already have their originals. Each later inquiry keeps
  its own set.
- Pass the event ID and revision to `OriginalPhotos`. It reads only the
  private form list and renders nothing when the event has no attachments.
  Opening Event details never requires downloading progress notes.
  Approved staff can view attached pages. All requests use the CRM bearer
  token and bypass caches. The browser has no direct access to either table.
- Explicit discard deletes the unsaved form and cascades to its pages.
  Retry after a rejected draft retires the old ID and sends the current
  photos to a fresh draft. Once the server rejects an image, that side
  still needs a choice and its rejected bytes are never sent again.
  Abandoned drafts become inaccessible after 24 hours.
  Starting another upload session sweeps expired forms. A reload loses
  in-memory unsaved changes. Saved originals can be reopened from the event.

Run the worktree checks and `node scripts/crm-db.mjs test` with the repo's
isolated fixtures. The photo integration script creates tiny images in
memory and uses two authenticated staff accounts and an unapproved account.
