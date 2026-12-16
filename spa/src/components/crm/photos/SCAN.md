# Reading an intake form

**Verification status** — provisional mapping. No approved blank form, version
list, redacted examples or model results were available in the project.
Paper [A2 and A3](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2)
and [ScanReview](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa3)
show the intended review. Only the reverse labels for budget, next steps and
progress rows are legible enough to reference. The front and exact positions
of questions still need confirmation against an approved blank form.
Do not use the photos embedded in designs as fixtures.

## Contract for scanned review

Use [scan.ts](../../../utils/lib/crm/scan.ts) and
[scanIntake.ts](../../../utils/lib/crm/scanIntake.ts). POST a JSON object with
`draft_id`, `front` and `back` from the current photo selection to
`/api/crm/scan` with the current staff bearer. Both versions are required.
The server checks creator, expiry, unattached state and versions inside staff
transactions before and after inference. Inference holds no database lock.

A successful response is a `ScanDraftV1` with `version: 1`, `photos` bound to the
exact selection, `pages` with front/back readability, an inquiry and ordered
arrays. Use `parseScanResponse` with that selection. A present answer has
`raw`, `side` and `uncertain`. Missing means unknown. An illegible page
may have no readings. A fully empty response fails. Never join people or
functions by their array index across two reads.

| Form question or intended field | Draft path | What Continue does |
| --- | --- | --- |
| Number, inquiry date, channel, referral, bride | inquiry.form_number, received_on, channel, referral_source, bride_name | Prepares inquiry fields. Staff supplies a missing date and channel. |
| Each person, mobile, role, duties | contacts[].full_name, phone, relationship, responsibilities | Creates local keys. Staff chooses the primary when multiple people appear. Shared phones require the normal match decision. |
| Each function, schedule and guests | functions[].name, event_date, start_time, end_time, guest_count, notes | One keyed function per row. Zero guests stays zero. Times are local IST. |
| Venues, tick boxes and notes | functions[].venues, dj, kitchen, valet, beach_setup, stay_requested, service_notes | Imports exact comma-separated venue labels and explicit yes, no or unsure. Unknown labels and doubtful marks stay visible in review and leave the editor unset. |
| Each overnight property | functions[].stays[].property, guest_count, arrival_date, arrival_time, departure_date, departure_time, notes | Retains details for comparison under their function. |
| General budget (reverse), estimate | inquiry.budget, estimate | INR strings through the shared currency parser. No quote stage changes. |
| Options, charges, deposits and revisions | quotes[].name, amount, gst, inclusions, extras, deposit, deposit_terms, revision, notes | Offers each original option in the quote editor. Done adds a checked option. An existing estimate remains a separate current option. Only exact GST labels, legible amounts, inclusions and deposit fields prefill. A revision leaves price blank. Free-text extras, notes and revisions stay in comparison. No sent status or history is inferred. |
| What are next steps? (reverse) | inquiry.next_promise and next_steps[].action, recipient, assignee, due_date, due_time, note | Imports a clear promise. Written actions remain for comparison. Set the actual reminder date, time and recipient in intake. |
| Handwriting and progress rows (reverse Date, Sales Associate Name, Notes) | inquiry.notes and progress[].date, author, notes | General notes enter the editor. Historical progress remains for comparison. No impersonation or backdating. |

`needsCheck` flags sensitive answers even when legible. Invalid digits, dates,
amounts, counts and ticks keep their original text with uncertainty set.
Uncertain answers never prefill an editor. Explicitly continuing on a pristine
intake seeds editable values once. A re-read displays a separate comparison.
It cannot overwrite a correction, refill a clear, change assignments or mutate
the frozen save command. Reading never calls match, save or messaging.
Comparison-only fields remain in the in-memory reading during intake. They
are not separate saved CRM fields. Return via Review photos → View reading.
Replacement photos invalidate the old reading. After an import, changing or removing
the originals requires a new comparison and match check before saving.
A definitive rejection during reading re-uploads the local pages to a fresh
draft without deleting a potentially newer pair. Reload loses unsaved work.
Only explicit event save attaches the selected originals.

## Local provider and verification

Reading defaults off. Use synthetic pictures only. Photo allocation reports
`scan_available`. Without a configured reader the camera continues directly
to manual entry. When a configured provider fails, keep both pages for retry
or manual entry. Cancellation requests interrupt outstanding inference if
the connection close reaches the server. Already sent bytes cannot be recalled.
Worktree Dev accepts
one optional numeric loopback port. It never forwards hosted settings.
Use an unused port dedicated to this checkout and a local multimodal model
that supports two images and JSON object mode. For example, with a compatible
llama.cpp server, matching local weights and projector already installed,
run the following in separate terminals from this checkout. Use paths to
your own approved local files and stop the local model when finished.

```sh
llama-server --host 127.0.0.1 --port 18924 --alias crm-vision -m "$LOCAL_VISION_MODEL" --mmproj "$LOCAL_PROJECTOR" --ctx-size 16384
CRM_VISION_LOCAL_PORT=18924 node scripts/worktree.mjs dev
```

Sign in with a [synthetic staff account](../../../../../supabase/README.md#crm-development).
Open + → Scan a paper form and choose two locally created synthetic images.
Try two functions with different services, a crossed-out price and a blank
reverse. Compare both sides before continuing. Run the worktree check and
fresh CRM database suite. The adapter test runs an ephemeral loopback HTTP
responder against generated images. Its answers are synthetic. No accuracy
or compatibility with particular weights has been established.

## Serverless deployment boundary

A future deployment can use a separately approved HTTPS endpoint implementing
the same multimodal chat completions protocol. No local daemon is needed on
the host. Keep this disabled until the data owner approves processing,
retention, request logging, quotas and an accuracy pilot. Server-only settings
are `CRM_VISION_MODE=approved-https`, `CRM_VISION_HTTPS_ORIGIN` (canonical HTTPS
origin only, no trailing slash, path or credentials), `CRM_VISION_MODEL` and
`CRM_VISION_API_KEY` from the host's secret store. Leave the local port unset.
Never expose these settings through Next public variables.

The adapter POSTs to `/v1/chat/completions` without following redirects. Only
the prompt and two rotated, resized, metadata-stripped JPEG copies go to the
reader. It gets no staff token, filename, draft ID or database access.
The first completed choice must contain a JSON object matching the vocabulary
above. The response cap is 256 KiB. Allow for a 45-second reader timeout and
verification within the route budget. No raw provider diagnostics go to the
browser. Unsupported input, bad output, timeout and unavailability produce
415, 422, 504 and 503 respectively. Keep body logging disabled end to end.
Validate with approved redacted multi-function, ambiguous-price and unreadable
samples outside Git before rollout. Record only aggregate outcomes.
