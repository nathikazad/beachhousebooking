import type { SupabaseClient } from "@supabase/supabase-js";
import type { SectionEdit } from "../../../utils/lib/crm/contracts";
import { getEvent, type EventRecord } from "../../../utils/lib/crm/reads";

// A retry can see a newer revision because the first response was lost.
// Compare the full normalized section, including the child identity.
function matches(record: EventRecord, edit: SectionEdit) {
  switch (edit.section) {
    case "inquiry":
      return (
        record.received_on === edit.received_on &&
        record.channel === edit.channel &&
        record.referral_source === edit.referral_source &&
        record.form_number === edit.form_number &&
        record.bride_name === edit.bride_name
      );
    case "contact": {
      const contact = record.contacts[0];
      return (
        contact.id === edit.child_id &&
        contact.person.full_name === edit.full_name &&
        contact.person.phone_e164 === edit.phone &&
        contact.relationship === edit.relationship
      );
    }
    case "function": {
      const first = record.functions[0];
      return (
        first.id === edit.child_id &&
        first.name === edit.name &&
        first.event_date === edit.event_date &&
        (edit.event_month === undefined || first.event_month === edit.event_month) &&
        (first.start_time?.slice(0, 5) ?? null) === edit.start_time &&
        (first.end_time?.slice(0, 5) ?? null) === edit.end_time &&
        first.guest_count === edit.guest_count &&
        first.notes === edit.notes
      );
    }
  }
}

export async function saveSection(client: SupabaseClient, userId: string, edit: SectionEdit) {
  const {
    data: { session },
  } = await client.auth.getSession();
  if (!session || session.user.id !== userId) return "denied";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch("/api/crm/event-edit", {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
      body: JSON.stringify(edit),
    });
    if (response.status === 401 || response.status === 403) return "denied";
    if (response.status === 409) {
      const record = await getEvent(client, edit.eventId, controller.signal);
      if (!record) return "denied";
      return matches(record, edit) ? "saved" : "stale";
    }
    if (response.status === 400) return "invalid";
    if (!response.ok || (await response.json()).revision !== edit.revision + 1) return "failed";
    return "saved";
  } finally {
    clearTimeout(timer);
  }
}
