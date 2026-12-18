import { readEventRevision } from "./reads";
import type { AppointmentCommand } from "./appointments";
import type { SupabaseClient } from "@supabase/supabase-js";
import moment from "moment-timezone";
import { object, string, ValidationError } from "yup";
import { CrmInputError } from "./contracts";
import type { CrmRows } from "./database.types";

const zone = "Asia/Kolkata";

export function visitFields(now: Date) {
  const local = moment(now).tz(zone);
  return { date: local.format("YYYY-MM-DD"), time: local.format("HH:mm") };
}

export function visitTime(value: string, now: Date) {
  const date = moment(value).tz(zone);
  return date.format(date.year() === moment(now).tz(zone).year() ? "D MMM · h:mm a" : "D MMM YYYY · h:mm a");
}

export function visitInstant(date: string, time: string) {
  return date + "T" + time + ":00+05:30";
}

export const VISIT_NOTE_LIMIT = 2000;

export const visitTimestamp = string()
  .required()
  .matches(/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/)
  .test(
    "instant",
    "Invalid instant",
    (s) => !s.startsWith("0000") && moment.parseZone(s, moment.ISO_8601, true).isValid(),
  );
export const visitNote = string()
  .max(VISIT_NOTE_LIMIT)
  .matches(/^[^\u0000]*$/)
  .nullable();

const schema = object({
  event_id: string().uuid().required(),
  request_id: string().uuid().required(),
  visited_at: visitTimestamp,
  note: visitNote,
})
  .noUnknown()
  .required();

export function parseVisit(input: unknown, now: Date) {
  try {
    const value = schema.validateSync(input, { strict: true });
    if (Date.parse(value.visited_at) > now.getTime()) throw new CrmInputError("visited_at");
    return { ...value, note: value.note?.trim() || null };
  } catch (error) {
    if (error instanceof ValidationError) throw new CrmInputError(error.path || "input");
    throw error;
  }
}

export type VisitCommand = ReturnType<typeof parseVisit>;

const deletion = object({
  event_id: string().uuid().required(),
  request_id: string().uuid().required(),
  visit_id: string().uuid().required(),
})
  .noUnknown()
  .required();

export function parseVisitDeletion(input: unknown) {
  try {
    return deletion.validateSync(input, { strict: true });
  } catch (error) {
    if (error instanceof ValidationError) throw new CrmInputError(error.path || "input");
    throw error;
  }
}
export type VisitDeletion = ReturnType<typeof parseVisitDeletion>;
export type VisitResult = { visit_id: string; number: number; replayed: boolean };
export type Visit = Pick<
  CrmRows["crm_visits"],
  "id" | "visited_at" | "recorded_at" | "recorded_by" | "request_id" | "number" | "note"
> & {
  recorder: { display_name: string };
};

export async function readVisits(client: SupabaseClient, eventId: string, signal?: AbortSignal) {
  const rows: Visit[] = [];
  // Page by permanent number. An older visit logged during this read cannot shift earlier pages.
  for (;;) {
    let query = client
      .from("crm_visits")
      .select(
        "id,number,visited_at,recorded_at,recorded_by,request_id,note,recorder:crm_staff!recorded_by(display_name)",
      )
      .eq("event_id", eventId)
      .is("deleted_at", null)
      .order("number", { ascending: false })
      .limit(250);
    if (rows.length) query = query.lt("number", rows[rows.length - 1].number);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query.returns<Visit[]>();
    if (error) throw error;
    rows.push(...data);
    if (!data.length || data[data.length - 1].number === 1) break;
  }
  return rows.sort((a, b) => Date.parse(b.visited_at) - Date.parse(a.visited_at) || b.number - a.number);
}

export function visitIndicator(completed: number | undefined, scheduled = false) {
  return typeof completed === "number" ? { completed, scheduled } : null;
}

// An event revision brackets both paged reads. Every visit write advances it.
export async function changedVisitRevision(
  client: SupabaseClient,
  eventId: string,
  expected: number,
  signal: AbortSignal,
) {
  const revision = await readEventRevision(client, eventId, signal);
  return revision === expected ? null : revision;
}

export function openAppointments<
  T extends {
    is(column: string, value: null): unknown;
    eq(column: string, value: boolean): unknown;
  },
>(query: T, prefix: "" | "plans." = "") {
  query.is(prefix + "completed_visit_id", null);
  query.eq(prefix + "closed_by_event", false);
  query.is(prefix + "deleted_at", null);
  return query;
}

export function selectVisitCounts(client: SupabaseClient, fields: string, count?: "exact") {
  const query = client
    .from("crm_events")
    .select(fields + ",crm_visits(count),plans:crm_visit_appointments(count)", { count });
  query.is("crm_visits.deleted_at", null);
  return openAppointments(query, "plans.");
}

export type VisitCounts = { crm_visits?: { count: number }[] | null; plans?: { count: number }[] | null };
export function projectVisits({ crm_visits, plans }: VisitCounts) {
  const pending = plans?.[0]?.count;
  return typeof pending === "number" ? visitIndicator(crm_visits?.[0]?.count, pending > 0) : null;
}

export async function loadVisitIndicators(
  client: SupabaseClient,
  eventIds: readonly string[],
  signal?: AbortSignal,
) {
  const result = new Map<string, { completed: number; scheduled: boolean }>();
  // Count on the server. A visible parent with zero children differs from an unavailable parent.
  for (let i = 0; i < eventIds.length; i += 100) {
    const batch = eventIds.slice(i, i + 100);
    let offset = 0;
    while (offset < batch.length) {
      signal?.throwIfAborted();
      let query = selectVisitCounts(client, "id", "exact")
        .in("id", batch)
        .order("id")
        .range(offset, batch.length - 1);
      if (signal) query = query.abortSignal(signal);
      const { data, count, error } = await query.returns<(VisitCounts & { id: string })[]>();
      if (error) throw error;
      for (const row of data) {
        const visit = projectVisits(row);
        if (visit) result.set(row.id, visit);
      }
      offset += data.length;
      if (!data.length || count === null || offset >= count) break;
    }
  }
  return result;
}

// A deleted visit keeps its number. Deleting it never reopens a plan it completed.
export async function deleteVisit(client: SupabaseClient, userId: string, command: VisitDeletion) {
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  if (error || !session || session.user.id !== userId) return "denied";
  const response = await fetch("/api/crm/visits/delete", {
    method: "POST",
    headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401 || response.status === 403) return "denied";
  const result = await response.json();
  if (response.ok && typeof result?.visit_id === "string") return "saved";
  if (response.status === 409) return "conflict";
  return "uncertain";
}

export async function submitVisit(
  client: SupabaseClient,
  userId: string,
  command: VisitCommand | AppointmentCommand,
) {
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  if (error || !session || session.user.id !== userId) return "denied";
  const appointment = "operation" in command;
  const response = await fetch(appointment ? "/api/crm/appointments" : "/api/crm/visits", {
    method: "POST",
    headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401 || response.status === 403) return "denied";
  const result = await response.json();
  if (response.ok && typeof (appointment ? result?.appointment_id : result?.visit_id) === "string")
    return "saved";
  if (response.status === 400 && result?.kind === "invalid") return "invalid";
  if (response.status === 409) return "conflict";
  return "uncertain";
}
