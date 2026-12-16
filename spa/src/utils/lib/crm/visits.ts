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

export function visitTime(value: string) {
  return moment(value).tz(zone).format("D MMM YYYY · h:mm a");
}

export function visitInstant(date: string, time: string) {
  return date + "T" + time + ":00+05:30";
}

const schema = object({
  event_id: string().uuid().required(),
  request_id: string().uuid().required(),
  visited_at: string()
    .required()
    .matches(/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/)
    .test(
      "instant",
      "Invalid instant",
      (s) => !s.startsWith("0000") && moment.parseZone(s, moment.ISO_8601, true).isValid(),
    ),
  note: string().nullable(),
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
export type VisitResult = { visit_id: string; number: number; replayed: boolean };
export type Visit = Pick<CrmRows["crm_visits"], "id" | "visited_at" | "recorded_at" | "number" | "note"> & {
  recorder: { display_name: string };
};

export async function readVisits(client: SupabaseClient, eventId: string) {
  const rows: Visit[] = [];
  // Page by permanent number. An older visit logged during this read cannot shift earlier pages.
  for (;;) {
    let query = client
      .from("crm_visits")
      .select("id,number,visited_at,recorded_at,note,recorder:crm_staff!recorded_by(display_name)")
      .eq("event_id", eventId)
      .order("number", { ascending: false })
      .limit(250);
    if (rows.length) query = query.lt("number", rows[rows.length - 1].number);
    const { data, error } = await query.returns<Visit[]>();
    if (error) throw error;
    rows.push(...data);
    if (!data.length || data[data.length - 1].number === 1) break;
  }
  return rows.sort((a, b) => Date.parse(b.visited_at) - Date.parse(a.visited_at) || b.number - a.number);
}

export async function loadVisitIndicators(client: SupabaseClient, eventIds: readonly string[]) {
  const result = new Map<string, { completed: number; scheduled: boolean }>();
  // Count on the server. A visible parent with zero children differs from an unavailable parent.
  for (let i = 0; i < eventIds.length; i += 100) {
    const { data, error } = await client
      .from("crm_events")
      .select("id,crm_visits(count)")
      .in("id", eventIds.slice(i, i + 100))
      .returns<{ id: string; crm_visits: { count: number }[] }[]>();
    if (error) throw error;
    for (const row of data) {
      const count = row.crm_visits[0]?.count;
      if (typeof count === "number") result.set(row.id, { completed: count, scheduled: false });
    }
  }
  return result;
}
