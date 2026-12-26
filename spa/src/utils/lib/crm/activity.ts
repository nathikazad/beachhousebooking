import { sourceLabel } from "./inquirySource";
import { bookingStatus } from "./bookingLinks";
import { LOSS_TITLES } from "./outcomes";
import { GST_LABELS, gstLabel, type Gst } from "./quotes";
import { formatRupees } from "./pricing";
import moment from "moment-timezone";
import { actionLabel, personLabel, stageLabel } from "./labels";
import type { EventRecord } from "./reads";
import type { CrmRows } from "./database.types";

type History = CrmRows["crm_event_history"];
type Context = {
  contacts: { id: string; person: { full_name: string } }[];
  follow_ups: Pick<
    EventRecord["follow_ups"][number],
    "id" | "action" | "task" | "recipient_contact_id" | "assignee_staff_id" | "due_at"
  >[];
};
type Detail = Record<string, unknown>;
export type Activity = {
  id: string;
  actor: string;
  at: string;
  time: string;
  day: string;
  content:
    | { type: "note"; body: string }
    | { type: "change"; title: string; description: string; visit: boolean };
};
export type InquiryReport = {
  notes: string;
  roles: { name: string; relationship: string }[];
};
export type ProgressEntry = Activity & { inquiry?: InquiryReport };

const local = (time: string) => moment.parseZone(time, moment.ISO_8601, true).tz("Asia/Kolkata");
const fields = (input: unknown): Detail =>
  input && typeof input === "object" && !Array.isArray(input) ? (input as Detail) : {};
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
function tax(value: unknown) {
  const code = text(value);
  return Object.prototype.hasOwnProperty.call(GST_LABELS, code) ? gstLabel(code as Gst) : "";
}
const join = (...parts: string[]) => parts.filter(Boolean).join(" · ");
// A legacy send stored the package label as the first display line.
// Hide only that exact prefix, without altering any terms or history IDs.
function sentTerms(details: Record<string, unknown>) {
  const terms = text(details.terms);
  const name = text(fields(details.snapshot).name);
  const label = "Option · " + name;
  if (!name) return terms;
  if (terms === label) return "";
  return terms.startsWith(label + "\n") ? terms.slice(label.length + 1) : terms;
}

function pricingChanges(value: unknown) {
  const changed = Array.isArray(value) ? value : [];
  return join(
    changed.includes("budget_paise") ? "Customer budget" : "",
    changed.includes("estimate_paise") ? "Quoted amount" : "",
    changed.includes("next_promise") ? "Next step" : "",
  );
}
const when = (value: unknown) => {
  const date = local(text(value));
  return date.isValid() ? date.format("D MMM YYYY, h:mm a") : "";
};

type NamedRole = {
  id: string;
  name: string;
  role: InquiryReport["roles"][number];
  contactsAtCall: { id: string; name: string }[];
};

// An inquiry can link a new contact without a separate contact_added row.
// Its name is available on the event starting at this revision.
export function linkedContactRevision(eventId: string, history: History[]) {
  let revision = 0;
  for (const row of history) {
    if (row.event_id !== eventId || row.kind !== "inquiry_added") continue;
    const d = fields(row.details);
    if (!Array.isArray(d.contact_ids) || !d.contact_ids.some(text)) continue;
    if (typeof d.revision === "number" && Number.isSafeInteger(d.revision))
      revision = Math.max(revision, d.revision);
  }
  return revision;
}

function inquiryReport(
  details: Detail,
  contacts: ReadonlyMap<string, string>,
  namedRoles: NamedRole[],
): InquiryReport | undefined {
  // Early snapshots could also contain pricing and promises. Read only the
  // incoming event note and the roles explicitly reported on this call.
  const notes = text(fields(details.inquiry).notes);
  const roles: InquiryReport["roles"] = [];
  if (Array.isArray(details.reported_roles) && details.reported_roles.length) {
    const contactsAtCall = Array.from(contacts, ([id, name]) => ({ id, name }));
    for (const value of details.reported_roles) {
      const reported = fields(value);
      const id = text(reported.contact_id);
      const relationship = text(reported.relationship);
      if (!id || !relationship) continue;
      const name = contacts.get(id);
      const role = { name: name || "Contact name unavailable", relationship };
      if (name) namedRoles.push({ id, name, role, contactsAtCall });
      roles.push(role);
    }
  }
  if (notes || roles.length) return { notes, roles };
}

// Only the full staff timeline gets inquiry reports. Latest updates uses
// presentActivity directly and never receives these fields in its summary.
export function presentProgress(
  event: Context & { id: string },
  history: History[],
  names: ReadonlyMap<string, string>,
): ProgressEntry[] {
  const rows = history.filter((row) => row.event_id === event.id);
  const entries: ProgressEntry[] = presentActivity(event, rows, names);
  const namedRoles: NamedRole[] = [];
  const contacts = new Map(event.contacts.map(({ id, person }) => [id, person.full_name]));
  // A colleague can correct a name after the event loaded but before we read history.
  for (const row of rows) {
    const d = fields(row.details);
    const id = text(d.contact_id);
    if (!id) continue;
    if (row.kind === "contact_unlinked") contacts.delete(id);
    if ((row.kind === "contact_edited" || row.kind === "contact_added") && text(d.full_name))
      contacts.set(id, text(d.full_name));
  }
  // Reported roles reference event memberships, which survive corrections.
  // Walk back through the recorded pre-change names without reordering the entries.
  for (let i = rows.length - 1; i >= 0; i--) {
    const { kind, details } = rows[i];
    const d = fields(details);
    const contactId = text(d.contact_id);
    if (kind === "contact_edited" || kind === "contact_unlinked") {
      if (contactId) contacts.set(contactId, text(d.name));
    } else if (kind === "contact_added") {
      contacts.delete(contactId);
    } else if (kind === "inquiry_added") {
      if (entries[i]?.id === rows[i].id) {
        const report = inquiryReport(d, contacts, namedRoles);
        if (report) entries[i].inquiry = report;
      }
      if (Array.isArray(d.contact_ids)) d.contact_ids.forEach((id) => contacts.delete(text(id)));
    }
  }
  // A replacement can share the former contact’s name without ever being
  // on the same call. Compare distinct reported identities as well as peers.
  const reported = new Map<string, { id: string; name: string }>();
  for (const { id, name } of namedRoles) reported.set(id + ":" + name, { id, name });
  const people = Array.from(reported.values());
  for (const person of namedRoles) {
    person.role.name = personLabel(person, person.contactsAtCall.concat(people));
  }
  return entries;
}

// Rows arrive in database order (occurred_at, id). Keep microsecond precision
// by using that order directly, even if displayed times share a minute.
export function presentActivity(
  event: Context,
  history: History[],
  names: ReadonlyMap<string, string>,
): Activity[] {
  const work = new Map(event.follow_ups.map((f) => [f.id, f]));
  function reminder(value: unknown, snapshot?: unknown) {
    const id = text(value);
    if (!id) return "";
    // Older entries have only a link. Mark live details as current and do
    // not infer a past recipient from a contact that can since have changed.
    const row = snapshot ? fields(snapshot) : work.get(id);
    const assignee = names.get(text(row?.assignee_staff_id));
    const due = when(row?.due_at);
    return join(
      row && !snapshot ? "Current details" : "",
      text(row?.task) || actionLabel(text(row?.action)) || "Follow-up",
      text(fields(snapshot).recipient_name),
      due ? "Due " + due : "",
      assignee ? "Assigned to " + assignee : "",
      "#" + id.slice(-8),
    );
  }

  function describe(row: History, actor: string): Activity["content"] {
    const d = fields(row.details);
    const change = (title: string, description: string, visit = false) =>
      ({ type: "change", title, description, visit }) as const;
    const decision = join(text(d.reason), text(d.note));
    switch (row.kind) {
      case "created":
        return change("Event created", actor + " created this event.");
      case "notes_edited":
        return change("Event notes", actor + " edited the event notes.");
      case "quote_edited": {
        if (text(d.version_id) && text(d.title) && typeof d.amount_paise === "number")
          return change(d.previous_version_id ? "Quote corrected" : "Quote added",
            join(actor, text(d.title), formatRupees(d.amount_paise)));
        const count = Array.isArray(d.version_ids) ? d.version_ids.length : 0;
        if (d.source === "inquiry") return change("Quote updated", join(actor, "Terms added from inquiry"));
        const current = text(d.current_version_id);
        const changes = join(
          count ? (count === 1 ? "1 new version" : count + " new versions") : "",
          current && current !== text(d.previous_version_id) ? "Current quote changed" : "",
          pricingChanges(d.fields),
        );
        return change("Quote updated", changes ? join(actor, changes) : actor + " updated the event pricing.");
      }
      case "pricing_edited":
        return change("Pricing updated", join(actor, pricingChanges(d.fields)));
      case "contact_added":
        return change("Contact added", join(actor, text(d.full_name)));
      case "contact_edited":
        if (text(d.former_primary_id))
          return change("Primary contact changed", join(actor, text(d.full_name)));
        return change("Contact edited", actor + " updated the contact details.");
      case "contact_unlinked": {
        const count = Array.isArray(d.moves) ? d.moves.length : 0;
        return change(
          "Contact removed",
          join(
            actor,
            text(d.name),
            count ? count + (count === 1 ? " follow-up moved" : " follow-ups moved") : "",
          ),
        );
      }
      case "inquiry_edited":
        return change("Inquiry edited", actor + " updated the inquiry details.");
      case "photos_attached":
        return change("Original photos", actor + " attached a paper form.");
      case "inquiry_added": {
        const inquiry = fields(d.inquiry);
        const channel = text(inquiry.channel);
        const source = channel && sourceLabel({ channel, referral_source: text(inquiry.referral_source) });
        const bride = text(inquiry.bride_name);
        const form = text(inquiry.form_number);
        return change(
          "Inquiry added",
          join(
            actor + " added another inquiry.",
            source && "Inquiry source · " + source,
            bride && "Bride · " + bride,
            form && "Form number · " + form,
          ),
        );
      }
      case "function_added":
      case "function_edited":
      case "function_deleted":
      case "function_restored":
        return change("Function " + row.kind.slice(9), join(actor, text(d.name)));
      case "progress_note":
        if (text(d.body)) return { type: "note", body: text(d.body) };
        return change("Update unavailable", actor);
      case "follow_up_added":
      case "follow_up_rescheduled":
      case "follow_up_edited":
      case "follow_up_assigned":
      case "follow_up_deleted":
      case "follow_up_restored":
      case "follow_up_reopened":
      case "follow_up_completed": {
        const next = reminder(d.next_id, d.next);
        const assigned = names.get(text(d.assignee_staff_id));
        const previous = text(fields(d.before).assignee_staff_id);
        const current = text(fields(d.after).assignee_staff_id);
        const priorRep = previous && current && previous !== current && names.get(previous);
        const task = reminder(d.follow_up_id, d.work ?? d.after);
        return change(
          (text(fields(d.after).task) ? "Reminder " : "Follow-up ") + row.kind.slice(10),
          join(
            actor,
            assigned && !d.work && !d.after ? "Assigned to " + assigned : "",
            task,
            priorRep ? "Previously assigned to " + priorRep : "",
            next ? "Next — " + next : "",
          ),
        );
      }
      case "follow_ups_closed": {
        const count = Array.isArray(d.follow_up_ids) ? d.follow_up_ids.length : 0;
        return change(
          "Follow-ups closed",
          join(actor, count ? String(count) + " closed" : "", stageLabel(text(d.stage))),
        );
      }
      case "owner_changed": {
        const owner = names.get(text(d.owner_staff_id));
        return change("Owner changed", owner ? actor + " assigned this event to " + owner + "." : actor);
      }
      case "visit_scheduled":
      case "visit_rescheduled": {
        const previous = when(d.previous_scheduled_at);
        if (previous && d.previous_scheduled_at === d.scheduled_at)
          return change("Visit plan edited", join(actor, previous, text(d.note)), true);
        return change(
          row.kind === "visit_scheduled" ? "Visit scheduled" : "Visit rescheduled",
          join(actor, previous ? "From " + previous : "", when(d.scheduled_at), text(d.note)),
          true,
        );
      }
      case "visit_plan_deleted":
        return change("Planned visit deleted", join(actor, when(d.scheduled_at), text(d.note)), true);
      case "visit_deleted": {
        const number = typeof d.number === "number" ? " " + d.number : "";
        return change("Site visit" + number + " deleted", join(actor, when(d.visited_at)), true);
      }
      case "visits_closed": {
        const count = Array.isArray(d.appointment_ids) ? d.appointment_ids.length : 0;
        return change(
          "Visits closed",
          join(actor, count ? String(count) + " closed" : "", stageLabel(text(d.stage))),
          true,
        );
      }
      case "visit_logged":
      case "visit_completed": {
        const number = typeof d.number === "number" ? " " + d.number : "";
        return change(
          "Site visit" + number,
          join(
            actor + (row.kind === "visit_logged" ? " logged a visit." : " marked the visit complete."),
            when(d.visited_at),
            text(d.note),
          ),
          true,
        );
      }
      case "quote_sent":
      case "no_response":
      case "inquiry_declined":
      case "quote_declined": {
        const amount =
          typeof d.amount_paise === "number" && Number.isSafeInteger(d.amount_paise)
            ? formatRupees(d.amount_paise)
            : "";
        return change(
          row.kind === "quote_sent" ? "Quote sent" : LOSS_TITLES[row.kind],
          join(actor, amount, tax(d.gst), sentTerms(d), decision),
        );
      }
      case "inquiry_reopened": {
        const owner = names.get(text(d.owner_staff_id));
        return change(
          "Inquiry reopened",
          join(actor, d.stage === "new_inquiry" ? "New inquiry" : stageLabel(text(d.stage)),
            owner ? "Owner " + owner : "", reminder(d.follow_up_id, d.work)),
        );
      }
      case "hold_placed":
        return change("Hold placed", join(actor, "#" + text(d.booking_id), "Preconfirmed"));
      case "hold_released":
        return change("Hold released", join(actor, "#" + text(d.booking_id), "Returned to Inquiry"));
      case "booking_status_changed":
        return change("Booking status changed", join(actor, "#" + text(d.booking_id), bookingStatus(text(d.status))));
      case "booking_coverage_ended":
        return change("Booking coverage ended", join(actor, "#" + text(d.booking_id), bookingStatus(text(d.status))));
      case "booking_released":
        return change("Booking coverage released", join(actor, "#" + text(d.booking_id)));
      case "booking_linked":
        return change("Booking linked", join(actor, "#" + text(d.booking_id), bookingStatus(text(d.status))));
      case "stage_changed":
        return change("Stage changed", join(actor, stageLabel(text(d.stage)), decision));
      default:
        return change("Event updated", actor);
    }
  }

  return history.map((row) => {
    const at = local(row.occurred_at);
    const actor = row.actor_staff_id
      ? names.get(row.actor_staff_id) ?? "Staff member"
      : fields(row.details).source === "migration" ? "Data migration" : "Booking";
    return {
      id: row.id,
      actor,
      at: row.occurred_at,
      day: at.format("ddd, D MMM YYYY"),
      time: at.format("h:mm a"),
      content: describe(row, actor),
    };
  });
}
