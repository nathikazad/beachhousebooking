import { expect, it } from "vitest";
import { linkedContactRevision, presentActivity, presentProgress } from "./activity";

const names = new Map([
  ["one", "Tejas"],
  ["two", "Yasmin"],
]);
const work = {
  action: "call",
  due_at: "2026-12-19T14:00:00Z",
  recipient_contact_id: "c",
  assignee_staff_id: "one",
};
const event = {
  contacts: [],
  follow_ups: [
    { ...work, task: "Call about the menu", id: "abc12345" },
    { ...work, task: "Call", id: "xyz98765" },
  ],
};
const entry = (kind: string, details: unknown = {}, at = "2026-12-17T18:35:00Z") => ({
  event_id: "e",
  actor_staff_id: "two",
  id: kind,
  kind,
  details,
  occurred_at: at,
});

it("keeps server order across Indian midnight and attributes changes to the editor", () => {
  const entries = presentActivity(
    event,
    [
      entry("created", {}, "2026-12-17T18:29:59.999999Z"),
      entry("inquiry_edited"),
      entry("progress_note", { body: "Internal" }),
      entry("unknown", { private: "hidden" }),
      entry("progress_note", null),
    ],
    names,
  );
  expect(entries.map((e) => [e.day, e.time]).slice(0, 2)).toEqual([
    ["Thu, 17 Dec 2026", "11:59 pm"],
    ["Fri, 18 Dec 2026", "12:05 am"],
  ]);
  expect(entries[1].content).toMatchObject({
    description: "Yasmin updated the inquiry details.",
  });
  expect(entries[2]).toMatchObject({
    actor: "Yasmin",
    content: { type: "note", body: "Internal" },
  });
  expect(entries[3].content).toMatchObject({
    title: "Event updated",
    description: "Yasmin",
  });
  expect(entries[4].content.type).toBe("change");
});

it("attributes an attached form without exposing its private references", () => {
  const [item] = presentActivity(event, [entry("photos_attached", { draft_id: "private" })], names);
  expect(item.content).toMatchObject({
    title: "Original photos",
    description: "Yasmin attached a paper form.",
  });
  expect(JSON.stringify(item)).not.toContain("private");
});

it("distinguishes identical reminders, their replacements and historical assignments", () => {
  const entries = presentActivity(
    event,
    [
      entry("follow_up_completed", {
        follow_up_id: "abc12345",
        next_id: "xyz98765",
      }),
      entry("follow_up_completed", { follow_up_id: "xyz98765" }),
      entry("follow_up_rescheduled", {
        follow_up_id: "xyz98765",
        after: { ...work, action: "visit" },
      }),
    ],
    names,
  );
  expect(entries[0].content).toMatchObject({
    title: "Follow-up completed",
    description: expect.stringMatching(/Yasmin.*Call.*Tejas.*abc12345.*Next.*xyz98765/),
  });
  expect(entries[1].content).toMatchObject({
    description: expect.stringMatching(/Call.*xyz98765/),
  });
  expect(entries[2].content).toMatchObject({
    description: expect.stringContaining("Visit"),
  });
});

it("uses the same format for decisions, distinguishing zero from unknown", () => {
  const entries = presentActivity(
    event,
    [
      entry("owner_changed", { owner_staff_id: "one" }),
      entry("visit_completed", { number: 2, note: "Reviewed seating" }),
      entry("quote_sent", { amount_paise: 0 }),
      entry("quote_declined", { reason: "Price too high" }),
      entry("stage_changed", { stage: "lost" }),
      entry("quote_sent", { amount_paise: 32500001 }),
      entry("quote_sent", { amount_paise: Number.MAX_SAFE_INTEGER, terms: "Tax · GST included" }),
    ],
    names,
  );
  expect(entries.map((e) => e.content.type === "change" && e.content.description)).toEqual([
    "Yasmin assigned this event to Tejas.",
    "Yasmin marked the visit complete. · Reviewed seating",
    "Yasmin · ₹0",
    "Yasmin · Price too high",
    "Yasmin · Lost",
    "Yasmin · ₹3,25,000.01",
    "Yasmin · ₹9,00,71,99,25,47,409.91 · Tax · GST included",
  ]);
});

it("shows historical sent terms without displaying the retired label or changing the record", () => {
  const body = "Tax · GST included\nOptional extra · Tea · ₹50\nDeposit terms · On arrival";
  const stored = {
    amount_paise: 35000,
    snapshot: { name: "Old package" },
    terms: "Option · Old package\n" + body,
  };
  const [old, current, literal] = presentActivity(
    event,
    [
      entry("quote_sent", stored),
      entry("quote_sent", { amount_paise: 35000, terms: body }),
      entry("quote_sent", { amount_paise: 35000, terms: "Includes · Option · Old package" }),
    ],
    names,
  );
  expect(old.content).toEqual(current.content);
  expect(old.content).toMatchObject({ description: "Yasmin · ₹350 · " + body });
  expect(literal.content).toMatchObject({ description: "Yasmin · ₹350 · Includes · Option · Old package" });
  expect(stored.terms).toBe("Option · Old package\n" + body);
});

it("uses the assignment snapshot and separates closed appointments from completed visits", () => {
  const entries = presentActivity(
    event,
    [
      entry("follow_up_assigned", {
        follow_up_id: "abc12345",
        after: { ...work, assignee_staff_id: "two" },
      }),
      entry("follow_up_edited", { follow_up_id: "xyz98765", after: work }),
      entry("visit_scheduled", { scheduled_at: "2026-12-17T18:35:00Z" }),
      entry("visit_rescheduled", {
        previous_scheduled_at: "2026-12-17T18:35:00Z",
        scheduled_at: "2026-12-18T12:30:00Z",
      }),
      entry("visits_closed", { appointment_ids: ["a", "b"], stage: "lost" }),
      entry("follow_ups_closed", { follow_up_ids: ["a"], stage: "converted" }),
    ],
    names,
  );
  expect(entries[0].content).toMatchObject({
    title: "Follow-up assigned",
    description: expect.stringContaining("Assigned to Yasmin"),
  });
  expect(entries[1].content).toMatchObject({
    title: "Follow-up edited",
    description: expect.stringContaining("xyz98765"),
  });
  expect(entries[2].content).toMatchObject({
    title: "Visit scheduled",
    description: "Yasmin · 18 Dec 2026, 12:05 am",
  });
  expect(entries[3].content).toMatchObject({
    description: "Yasmin · From 18 Dec 2026, 12:05 am · 18 Dec 2026, 6:00 pm",
  });
  expect(entries[4].content).toMatchObject({
    title: "Visits closed",
    description: "Yasmin · 2 closed · Lost",
  });
  expect(entries[5].content).toMatchObject({
    title: "Follow-ups closed",
    description: "Yasmin · 1 closed · Legacy booking coverage",
  });
});

it("retains both historical recipients even before the details panel has the replacement", () => {
  const entries = presentActivity(
    event,
    [
      entry("follow_up_completed", {
        follow_up_id: "abc12345",
        work: { ...work, recipient_name: "Original" },
        next_id: "missing1",
        next: { ...work, action: "send_quote", recipient_name: "Planner" },
      }),
      entry("follow_up_completed", {
        follow_up_id: "abc12345",
        next_id: "missing2",
      }),
    ],
    names,
  );
  expect(entries[0].content).toMatchObject({
    description: expect.stringMatching(/Call.*Original.*Next.*Send quote.*Planner.*#missing1/),
  });
  expect(entries[1].content).toMatchObject({
    description: expect.stringMatching(/Current details.*Call about the menu.*Next.*Follow-up.*#missing2/),
  });
});

it("names only the pricing fields changed, never their values or a quote decision", () => {
  const [item] = presentActivity(
    event,
    [
      entry("pricing_edited", {
        fields: ["estimate_paise", "next_promise", "unexpected"],
        next_promise: "Discuss options",
        estimate_paise: 4100000,
      }),
    ],
    names,
  );
  expect(item.content).toEqual({
    type: "change",
    title: "Pricing updated",
    description: "Yasmin · Quoted amount · Next step",
    visit: false,
  });
});

it("distinguishes quote revisions, selections and matched additions without showing private values", () => {
  const entries = presentActivity(
    event,
    [
      entry("quote_edited", {
        version_ids: ["new"],
        previous_version_id: "same",
        current_version_id: "same",
        fields: ["budget_paise", "next_promise", "unexpected"],
        budget_paise: 500000,
        next_promise: "Private",
        revision_note: "Private",
      }),
      entry("quote_edited", {
        version_ids: [],
        previous_version_id: "old",
        current_version_id: "new",
        fields: ["estimate_paise"],
        amount_paise: 123,
      }),
      entry("quote_edited", {
        source: "inquiry",
        version_ids: ["one", "two"],
        previous_version_id: null,
        current_version_id: "preserved",
      }),
      entry("quote_edited"),
    ],
    names,
  );
  expect(entries.map((e) => e.content.type === "change" && e.content.description)).toEqual([
    "Yasmin · 1 new version · Customer budget · Next step",
    "Yasmin · Current quote changed · Quoted amount",
    "Yasmin · Terms added from inquiry",
    "Yasmin updated the event pricing.",
  ]);
});

it("attributes contact changes without displaying phone snapshots, roles or transfer IDs", () => {
  const details = {
    full_name: "Riya",
    phone_e164: "private phone",
    after: { responsibilities: "private role" },
  };
  const rows = presentActivity(
    event,
    [
      entry("contact_added", details),
      entry("contact_edited", { ...details, former_primary_id: "private id" }),
      entry("contact_unlinked", {
        name: "Riya",
        before_phone_e164: "private phone",
        moves: [{ work_id: "private id" }],
      }),
    ],
    names,
  );
  expect(rows.map((r) => r.content)).toMatchObject([
    { title: "Contact added", description: "Yasmin · Riya" },
    { title: "Primary contact changed", description: "Yasmin · Riya" },
    { title: "Contact removed", description: "Yasmin · Riya · 1 follow-up moved" },
  ]);
  expect(JSON.stringify(rows)).not.toContain("private");
});

it("names both people when a task changes rep and due time together", () => {
  const [entryView] = presentActivity(
    event,
    [
      entry("follow_up_rescheduled", {
        follow_up_id: "abc12345",
        before: { ...work, assignee_staff_id: "two" },
        after: work,
      }),
    ],
    names,
  );
  expect(entryView.content).toMatchObject({
    title: "Follow-up rescheduled",
    description: expect.stringMatching(/Yasmin.*Due.*Assigned to Tejas.*Previously assigned to Yasmin/),
  });
});

it("keeps the verified hold distinct from a release of its CRM coverage", () => {
  const entries = presentActivity(
    event,
    [
      entry("booking_linked", { booking_id: "37", status: "preconfirmed" }),
      entry("booking_released", { booking_id: "37" }),
    ],
    names,
  );
  expect(entries[0].content).toMatchObject({
    title: "Booking linked",
    description: expect.stringMatching(/Yasmin.*#37.*Preconfirmed.*Hold/),
  });
  expect(entries[1].content).toMatchObject({
    title: "Booking coverage released",
    description: expect.stringMatching(/Yasmin.*#37/),
  });
});

it("credits real holds and releases separately from changed coverage", () => {
  const entries = presentActivity(
    event,
    [
      entry("hold_placed", { booking_id: "81" }),
      entry("hold_released", { booking_id: "81" }),
      entry("booking_coverage_ended", { booking_id: "17", status: "cancelled" }),
    ],
    names,
  );
  expect(entries.map((item) => item.content)).toMatchObject([
    { title: "Hold placed", description: "Yasmin · #81 · Preconfirmed" },
    { title: "Hold released", description: "Yasmin · #81 · Returned to Inquiry" },
    { title: "Booking coverage ended", description: "Yasmin · #17 · Cancelled" },
  ]);
});

it("credits an appointment note edit without reporting a time change", () => {
  const at = "2026-12-17T18:35:00Z";
  const edited = entry("visit_rescheduled", {
    scheduled_at: at,
    previous_scheduled_at: at,
    note: "East gate",
  });
  expect(presentActivity(event, [edited], names)[0].content).toMatchObject({
    title: "Visit plan edited",
    description: "Yasmin · 18 Dec 2026, 12:05 am · East gate",
    visit: true,
  });
});

it("tells a deleted plan apart from a deleted logged visit", () => {
  const at = "2026-12-17T18:35:00Z";
  const entries = presentActivity(
    event,
    [
      entry("visit_plan_deleted", { appointment_id: "a", scheduled_at: at, note: "East gate" }),
      entry("visit_deleted", { visit_id: "v", number: 3, visited_at: "2026-12-18T12:30:00Z" }),
      entry("visit_deleted", { visit_id: "w", visited_at: at }),
    ],
    names,
  );
  expect(entries.map((e) => e.content)).toEqual([
    {
      type: "change",
      title: "Planned visit deleted",
      description: "Yasmin · 18 Dec 2026, 12:05 am · East gate",
      visit: true,
    },
    { type: "change", title: "Site visit 3 deleted", description: "Yasmin · 18 Dec 2026, 6:00 pm", visit: true },
    { type: "change", title: "Site visit deleted", description: "Yasmin · 18 Dec 2026, 12:05 am", visit: true },
  ]);
});

it("describes silence separately from a pre-quote decline and shows the sent tax treatment", () => {
  const entries = presentActivity(
    event,
    [
      entry("inquiry_declined", { reason: "Date unavailable", amount_paise: null }),
      entry("no_response", { amount_paise: 32500001, gst: "extra_18", note: "Two calls" }),
      entry("quote_declined", { amount_paise: 0, gst: "included", reason: "Other", note: "Travel" }),
    ],
    names,
  );
  expect(entries.map((e) => e.content)).toMatchObject([
    { title: "Inquiry declined", description: "Yasmin · Date unavailable" },
    { title: "No response", description: "Yasmin · ₹3,25,000.01 · 18% GST extra · Two calls" },
    { title: "Quote declined", description: "Yasmin · ₹0 · GST included · Other · Travel" },
  ]);
});

it("keeps the additional inquiry summary limited to the supplied source, bride and paper reference", () => {
  const history = [
    {
      channel: "call",
      referral_source: "Expo",
      bride_name: "Meera",
      form_number: "001-A/5",
      notes: "Private",
      other: "Private",
    },
    { bride_name: "  ", form_number: "002" },
    { bride_name: "Nila" },
    { bride_name: { name: "Private" }, form_number: 42 },
    undefined,
  ].map((inquiry) => entry("inquiry_added", { inquiry, reported_roles: ["Private"] }));
  const message = "Yasmin added another inquiry.";
  expect(presentActivity(event, history, names).map((row) => row.content)).toEqual(
    [
      " · Inquiry source · Phone call · Expo · Bride · Meera · Form number · 001-A/5",
      " · Form number · 002",
      " · Bride · Nila",
      "",
      "",
    ].map((suffix) => ({
      type: "change",
      title: "Inquiry added",
      description: message + suffix,
      visit: false,
    })),
  );
});

const planner = { id: "planner", person: { full_name: "Maya", phone_e164: "private phone" } };
const father = { id: "father", person: { full_name: "Arun", phone_e164: "private phone" } };
const record = { ...event, id: "e", contacts: [father, planner] };

it("only needs the event revision that introduced the latest real membership", () => {
  expect(
    linkedContactRevision("e", [
      entry("inquiry_added", { contact_ids: ["first"], revision: 2 }),
      entry("inquiry_added", { contact_ids: ["second"], revision: 4 }),
      entry("inquiry_added", { contact_ids: [], revision: 5 }),
      entry("inquiry_added", { contact_ids: [null, " "], revision: 6 }),
      entry("inquiry_added", { contact_ids: ["broken"], revision: "7" }),
      entry("inquiry_added", null),
      { ...entry("inquiry_added", { contact_ids: ["foreign"], revision: 8 }), event_id: "other" },
    ]),
  ).toBe(4);
});

it("projects only the note and linked reports into full Progress, even for a broader legacy payload", () => {
  const added = entry("inquiry_added", {
    inquiry: {
      notes: "  First line\nSecond line  ",
      budget_paise: 987654,
      estimate_paise: 876543,
      next_promise: "private promise",
      progress_note: "private progress",
      referral_source: "private referral",
      other: "private extension",
    },
    reported_roles: [
      {
        contact_id: "planner",
        relationship: " Planner ",
        responsibilities: "Book rehearsal",
        phone: "private",
      },
      { contact_id: "father", responsibilities: "Approve menu", full_name: "private" },
    ],
    contact_ids: ["unrelated"],
  });
  const [full] = presentProgress(record, [added], names);
  const [summary] = presentActivity(record, [added], names);
  expect(full.inquiry).toEqual({
    notes: "First line\nSecond line",
    roles: [{ name: "Maya", relationship: "Planner" }],
  });
  expect(full.content).toEqual(summary.content);
  expect(JSON.stringify(full)).not.toMatch(/private|987654|876543|unrelated|contact_id/);
  expect(JSON.stringify(summary)).not.toMatch(/First line|Book rehearsal|Approve menu/);
});

it("uses the name at each call across corrections, removal and reuse of a number", () => {
  const inquiry = (id: string, relationship: string) => ({
    ...entry("inquiry_added", { reported_roles: [{ contact_id: "planner", relationship }] }),
    id,
  });
  const history = [
    inquiry("first", "Planner"),
    entry("contact_edited", { contact_id: "planner", name: "Maya", full_name: "Maya Shah" }),
    inquiry("second", "Friend"),
    entry("contact_unlinked", { contact_id: "planner", name: "Maya Shah", before_phone_e164: "private" }),
    entry("contact_added", { contact_id: "replacement", full_name: "Another person" }),
  ];
  const current = {
    ...record,
    contacts: [father, { id: "replacement", person: { full_name: "Another person" } }],
  };
  const reports = presentProgress(current, history, names).flatMap((row) => row.inquiry?.roles ?? []);
  expect(reports).toEqual([
    { name: "Maya", relationship: "Planner" },
    { name: "Maya Shah", relationship: "Friend" },
  ]);
  // The full history can be fresher than the event already open in the other rep’s tab.
  expect(presentProgress(record, history.slice(0, 3), names)[2].inquiry?.roles[0].name).toBe("Maya Shah");
});

it("distinguishes same-name contacts by the record’s short references, even on one phone", () => {
  const contacts = ["a", "b"].map((key) => ({
    ...planner,
    id: "123456" + key + "0-aba0-414b-9e06-fc2088a11501",
  }));
  const added = entry("inquiry_added", {
    reported_roles: [
      { contact_id: contacts[1].id, relationship: "Mother" },
      { contact_id: contacts[0].id, relationship: "Sister" },
    ],
  });
  const [row] = presentProgress({ ...record, contacts }, [added], names);
  expect(row.inquiry?.roles.map((r) => [r.name, r.relationship])).toEqual([
    ["Maya · 123456b", "Mother"],
    ["Maya · 123456a", "Sister"],
  ]);
  expect(JSON.stringify(row)).not.toMatch(/private|aba0/);
});

it("distinguishes a replacement namesake across inquiries even when the contacts never overlapped", () => {
  const oldId = "123456a0-aba0-414b-9e06-fc2088a11501";
  const newId = "123456b0-aba0-414b-9e06-fc2088a11501";
  const report = (id: string, contact_id: string, relationship: string) => ({
    ...entry("inquiry_added", { reported_roles: [{ contact_id, relationship }] }),
    id,
  });
  const history = [
    report("first", oldId, "Planner"),
    entry("contact_unlinked", { contact_id: oldId, name: "Maya" }),
    { ...entry("inquiry_added", { contact_ids: [newId] }), id: "linked" },
    report("second", newId, "Sister"),
    report("third", newId, "Mother"),
  ];
  const current = { ...record, contacts: [father, { ...planner, id: newId }] };
  const reports = presentProgress(current, history, names).flatMap((row) => row.inquiry?.roles ?? []);
  expect(reports.map((r) => [r.name, r.relationship])).toEqual([
    ["Maya · 123456a", "Planner"],
    ["Maya · 123456b", "Sister"],
    ["Maya · 123456b", "Mother"],
  ]);
  expect(JSON.stringify(reports)).not.toMatch(/aba0|private/);
});

it("ignores removed or malformed namesakes that did not report a role", () => {
  const history = [
    entry("contact_added", { contact_id: "former", full_name: "Maya" }),
    entry("contact_unlinked", { contact_id: "former", name: "Maya" }),
    entry("contact_added", { full_name: "Maya" }),
    entry("inquiry_added", { reported_roles: [{ contact_id: "planner", relationship: "Planner" }] }),
    entry("contact_edited", { name: "Maya" }),
  ];
  expect(presentProgress(record, history, names)[3].inquiry?.roles[0].name).toBe("Maya");
});

it("keeps a reported relationship without guessing the name before an old correction", () => {
  const history = [
    entry("inquiry_added", { reported_roles: [{ contact_id: "planner", relationship: "Sister" }] }),
    entry("contact_edited", { contact_id: "planner", person_id: "private", revision: 2 }),
  ];
  expect(presentProgress(record, history, names)[0].inquiry?.roles).toEqual([
    { name: "Contact name unavailable", relationship: "Sister" },
  ]);
});

it("keeps old notes, skips malformed fields and never guesses an unknown contact by position", () => {
  const history = [
    entry("inquiry_added", { inquiry: { notes: "Older note" } }),
    entry("inquiry_added", {
      inquiry: { notes: { body: "private" } },
      reported_roles: [
        "private",
        null,
        { responsibilities: "private" },
        { contact_id: "planner", relationship: 7 },
        { contact_id: "missing", relationship: "Aunt", responsibilities: ["private"] },
      ],
    }),
    entry("inquiry_added", { inquiry: { notes: "   " }, reported_roles: {} }),
    entry("inquiry_added", null),
    entry("created", { inquiry: { notes: "private" } }),
    { ...entry("contact_unlinked", { contact_id: "missing", name: "private" }), event_id: "other" },
  ];
  const rows = presentProgress(record, history, names);
  expect(rows.map((r) => r.inquiry)).toEqual([
    { notes: "Older note", roles: [] },
    { notes: "", roles: [{ name: "Contact name unavailable", relationship: "Aunt" }] },
    undefined,
    undefined,
    undefined,
  ]);
  expect(JSON.stringify(rows)).not.toMatch(/private|missing/);
});

it.each(["deleted", "restored", "completed"])("uses the saved task after a reminder is %s", (operation) => {
  const [item] = presentActivity(event, [
    entry("follow_up_" + operation, { follow_up_id: "gone", after: { task: "Send menu" } }),
  ], names);
  expect(item.content).toMatchObject({
    title: "Reminder " + operation, description: expect.stringContaining("Send menu"),
  });
});

it("distinguishes a migration from a later automatic Booking change", () => {
  const rows = ["migration", "booking"].map((source) => ({
    ...entry("stage_changed", { source, stage: "confirmed" }), actor_staff_id: null,
  }));
  expect(presentActivity(event, rows, names).map(row => row.actor)).toEqual(["Data migration", "Booking"]);
});
