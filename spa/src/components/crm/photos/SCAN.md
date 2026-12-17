# Reading an intake form

**Release boundary** — Merging the disabled reader authorizes no processing of
customer forms. Keep it off until staff sign off the field map, independent
held-out accuracy checks and the pilot, and the data owner approves the
processor, retention, logging and operational controls below. Approval of
the three masked test pairs covers that exercise alone.

**Verification status** — The owner identified the current form set. Local
label and layout checks covered ten front and ten reverse images. No identifying
answers are reproduced here. Three approved masked pairs were tested with
OpenAI. Two challenges use the same front with a deliberately obscured price,
one with a simulated unreadable reverse. The visible counts, venues and ticks
are a limited transcription check. Staff confirmation of ambiguous labels,
an independent answer key and acceptance of accuracy remain pending.
Paper [A2 and A3](https://app.paper.design/file/01M9T731902R011B5HVVQXWPB8/Pa2)
show the review journey.

## Field map for the current two-sided form

The two unlabelled areas below have no assigned business meaning. Keep the
transcription with its source page in review. Staff must compare it with the
original and explicitly enter any confirmed value. Leaving either blank is valid.

| Location | What to read | Interpretation |
| --- | --- | --- |
| Front header | Name, Phone Number, Today's Date, How did you learn about us? | First two are contact values. The date is received_on. The source is referral_source. Do not use referral as channel. Additional people, roles, channel and bride require explicit writing. |
| Front upper corner | Handwritten reference | Ignore. Do not infer or transcribe corner numbers. |
| Events Information | Which events are you planning? | Planning summary only. Ignore printed examples. Do not duplicate the detailed functions. |
| What are the event details? | Two panels, upper then lower | Each left column has Event Name, Number of People, Date and Time and Which venues? Keep checked Blue House, Glass House, Annex, Meadow Lane, Le Chalet and Villa Armati with that panel. Staff can add Daffodil during review even though the printed form has no Daffodil checkbox. |
| Each panel, right side | DJ and overnight accommodation, then kitchen and beach setup, then valet | Read each Yes/No pair independently. An empty pair is unknown. A strike, double mark or unclear tick needs review. Stay details need explicit writing beyond the accommodation answer. |
| Each panel, bottom right | How many people and a separate Yes/No pair without a clear label | Unassigned. Retain marked text in that panel's uncertain service_notes for comparison only. Do not change event guests, stay counts or valet. |
| Lower front | Quote and handwritten terms | Separate individual charges, tax, deposits and revised amounts from any event estimate. Omit a total unless written. |
| Reverse upper area | What's your general budget? and What are next steps? | Separate the customer's budget from prices. Ignore instructional text. Keep written actions separate from the actual reminder. |
| Reverse lower area | Four Progress Updates blocks with Date, Sales Associate Name and Notes | Preserve populated rows in order. No reassignment or automatic history writes. |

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
| Inquiry date, channel, referral, bride | inquiry.received_on, channel, referral_source, bride_name | Prepares inquiry fields. The source picker preserves explicit channel and referral pairs. A confident referral alone uses the neutral other channel. Staff supplies any missing date or source. |
| Each person, mobile, role | contacts[].full_name, phone, relationship | Creates local keys. Staff chooses the primary when multiple people appear. Shared phones require the normal match decision. |
| Each function, schedule and guests | functions[].name, event_date, start_time, end_time, guest_count | One keyed function per row. Legacy v1 functions[].notes are validated and ignored. Zero guests stays zero. Times are local IST. |
| Venues, tick boxes and notes | functions[].venues, dj, kitchen, valet, beach_setup, stay_requested, service_notes | Imports exact comma-separated venue labels and explicit yes, no or unsure. Unknown labels and doubtful marks stay visible in review and leave the editor unset. |
| Each overnight property | functions[].stays[].property, guest_count, arrival_date, arrival_time, departure_date, departure_time, notes | One editable row per stay with clear details under that function. Keep zero and partial rows. Only an explicit Yes requests a stay. No, Unsure or unanswered keeps details inactive. |
| General budget (reverse), estimate | inquiry.budget, estimate | INR strings through the shared currency parser. No quote stage changes. |
| Options, charges, deposits and revisions | quotes[].name, amount, gst, inclusions, extras, deposit, deposit_terms, revision, notes | Offers each original option in the quote editor. Done adds a checked option. An existing estimate remains a separate current option. Only exact GST labels, legible amounts, inclusions and deposit fields prefill. A revision leaves price blank. Free-text extras, notes and revisions stay in comparison. No sent status or history is inferred. |
| What are next steps? (reverse) | inquiry.next_promise and next_steps[].action, recipient, assignee, due_date, due_time, note | Imports a clear promise. Written actions remain for comparison. Set the actual reminder date, time and recipient in intake. |
| Handwriting and progress rows (reverse Date, Sales Associate Name, Notes) | inquiry.notes and progress[].date, author, notes | General handwriting, including schedule annotations, goes into event notes for review. Historical progress remains for comparison. No impersonation or backdating. |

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

**OpenAI review safeguards** — During testing the reader marked an obscured
amount and a disputed overnight tick as clear. The OpenAI adapter therefore
marks every budget, estimate, option price, deposit, revised amount and
overnight Yes/No answer uncertain. Service notes also require review because
unlabelled marks may be ambiguous. Staff compare these answers with the
original and enter confirmed details in the editor. Ignore corner numbers
entirely. Independently legible stay details stay with their function. This overrides the prefill behavior above for OpenAI.
A flagged transcription can still be wrong.

After staff reopen an inquiry, reading or comparing a new form does not
change its owner, recipient, reminders or attachments. Confirm the person
and the current event again before updating. A stale match must return to
review. Saving an update keeps the restored owner and existing reminders.

The stay editor owns check-in and check-out rules. If a date range is reversed,
both dates stay in review as unclear. For an invalid same-day time range, both
times stay unclear. Staff can still edit the other fields. A row with no clear
values remains in review only. Do not copy a function's venue or date into a
stay, infer a request from a property, or create a Booking hold from the scan.

## Local provider and verification

Reading defaults off. Use synthetic pictures only in worktree Dev. Photo allocation reports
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

## Local evaluation before release

The initial masked comparison does not cover the complete evaluation below.
Keep worktree development synthetic. Never use an unredacted original. Never commit images,
answer keys, transcriptions, screenshots or database exports.

1. Have a staff reviewer read both sides of an approved blank. Record its
   revision, exact labels, page and row positions, checkbox meanings and
   repeating group boundaries against the table above. Resolve omissions and
   ambiguous labels with the form owner and obtain their sign-off. Run the
   blank through the reader and check for invented answers.
2. Keep approved redacted inputs and independent expected answers outside
   the checkout in a restricted local folder. Confirm redaction on both sides,
   including margins and metadata, before uploading. Stop if the revision or
   approval differs or any personal information remains. Use a disposable isolated local
   database, an approved loopback model with request logging disabled and
   outbound access blocked. Confirm the model and projector versions. Do
   not use the test responder for this evaluation.
3. Upload both sides of the multi-function example in order. Compare the
   reading with the answer key before editing. Check contact digits, dates,
   guests, every tick and each stay's parent function. Compare quotes, actions
   and handwritten notes separately. Check for missing and extra rows.
4. For the ambiguous amount, confirm that the original mark is available,
   the amount is flagged and the editor leaves it blank. Correct it, reread
   and check the correction survives. For the unreadable page, check that
   no values come from it, both photos remain accessible and retry or manual
   completion works. Record any failure of the readable side too.
5. Discard each evaluation draft without saving an inquiry. Follow the approved
   cleanup procedure for the local copies, database and any backups.
   Record only the form and model revisions, aggregate correct, missed,
   extra and falsely certain values by field, recovery outcomes and reviewer
   sign-off. Keep release blocked until the owner accepts the results.

## Private OpenAI evaluation

Keep the normal app and tests disconnected from OpenAI. A separate server-side
evaluation process can load the owner-only configuration outside the checkout.
Use the approved HTTPS mode below with origin `https://api.openai.com`.
OpenAI requests set `store: false`. This does not establish a
retention agreement. Never load this file into Next.js Dev or a shared shell.
Start with synthetic images. Stop on configuration, quota or transport failure.

OpenAI receives a strict JSON schema derived from the same field vocabulary
used for review. Its required null placeholders become absent cells before
the standard parser checks each row and page. Loopback readers still use
JSON object mode with omitted blanks. The initial GPT-4.1 test in object mode
failed validation twice in three pairs. The high-detail test uses `gpt-5.4`
with original image detail on the two stripped copies and low reasoning effort.

Before any external sample test, require explicit approval of the exact
irreversibly redacted images, processor, retention and handling. Check both
sides visually and with local OCR, flatten and remove metadata, and verify
the approved image hashes immediately before sending. Never upload customer
identifiers, original files or unapproved derivatives. Separate induced
obscuration tests from naturally difficult readings in the report. Apply the
same review and cleanup requirements as for the local evaluation above.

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
