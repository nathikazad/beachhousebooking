import type { SupabaseClient } from "@supabase/supabase-js";
import moment from "moment-timezone";
import { mixed, number, object, string, ValidationError } from "yup";
import { CrmInputError } from "./contracts";
import type { CrmRows } from "./database.types";
import { indiaDate } from "./workspace";

const id = string().uuid().required();
const instant = string()
  .required()
  .matches(/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?(Z|[+-](0\d|1[0-4]):[0-5]\d)$/)
  .test(
    "instant",
    "Invalid instant",
    (s) => !s.startsWith("0000") && moment.parseZone(s, moment.ISO_8601, true).isValid(),
  );
const common = { event_id: id, request_id: id, note: string().nullable() };
const existing = { appointment_id: id, version: number().integer().positive().max(2147483647).required() };
const schedule = object({
  ...common,
  operation: mixed<"schedule">().oneOf(["schedule"]).required(),
  scheduled_at: instant,
})
  .noUnknown()
  .required();
const edit = object({
  ...common,
  ...existing,
  operation: mixed<"edit">().oneOf(["edit"]).required(),
  scheduled_at: instant,
})
  .noUnknown()
  .required();
const complete = object({
  ...common,
  ...existing,
  operation: mixed<"complete">().oneOf(["complete"]).required(),
  visited_at: instant,
})
  .noUnknown()
  .required();

// Validate shape here. Only the locked write can tell a past plan from a retry.
export function parseAppointment(input: unknown) {
  if (!input || typeof input !== "object" || !("operation" in input)) throw new CrmInputError("operation");
  const schema = input.operation === "complete" ? complete : input.operation === "edit" ? edit : schedule;
  try {
    const value = schema.validateSync(input, { strict: true });
    return { ...value, note: value.note?.trim() || null };
  } catch (error) {
    if (error instanceof ValidationError) throw new CrmInputError(error.path || "input");
    throw error;
  }
}
export type AppointmentCommand = ReturnType<typeof parseAppointment>;
export type AppointmentResult = { appointment_id: string; replayed: boolean };
type Plan = CrmRows["crm_visit_appointments"];
export type Appointment = Pick<Plan, "id" | "scheduled_at" | "version" | "note"> & {
  scheduler: { display_name: string };
};
export type TodayAppointment = Pick<Plan, "id" | "event_id" | "scheduled_at" | "note"> & {
  event: {
    contacts: { person: { full_name: string } }[];
    functions: Pick<CrmRows["crm_functions"], "name" | "event_date">[];
  };
};

function openPlans(client: SupabaseClient, fields: string) {
  return client
    .from("crm_visit_appointments")
    .select(fields, { count: "exact" })
    .is("completed_visit_id", null)
    .eq("closed_by_event", false)
    .order("scheduled_at")
    .order("id");
}

async function pages<T>(
  read: (
    start: number,
    end: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: unknown;
    count: number | null;
  }>,
) {
  const rows: T[] = [];
  for (;;) {
    const { data, error, count } = await read(rows.length, rows.length + 199);
    if (error) throw error;
    if (!data || count === null || (!data.length && count > rows.length))
      throw Error("Incomplete appointments");
    rows.push(...data);
    if (rows.length >= count) return rows;
  }
}

export function readAppointments(client: SupabaseClient, eventId: string) {
  return pages<Appointment>((start, end) =>
    openPlans(client, "id,scheduled_at,version,note,scheduler:crm_staff!scheduled_by(display_name)")
      .eq("event_id", eventId)
      .range(start, end)
      .returns<Appointment[]>(),
  );
}

export function listOwnerAppointments(client: SupabaseClient, staffId: string, now: Date) {
  const startOfDay = Date.parse(indiaDate(now) + "T00:00:00+05:30");
  return pages<TodayAppointment>((start, end) =>
    openPlans(
      client,
      `id,event_id,scheduled_at,note,
     event:crm_events!inner(contacts:crm_event_contacts(person:crm_people(full_name)),
       functions:crm_functions(name,event_date))`,
    )
      .eq("event.owner_staff_id", staffId)
      .in("event.stage", ["new_inquiry", "quote_sent"])
      .eq("event.contacts.is_primary", true)
      .order("position", { referencedTable: "event.functions" })
      .gte("scheduled_at", new Date(startOfDay).toISOString())
      .lt("scheduled_at", new Date(startOfDay + 86400000).toISOString())
      .range(start, end)
      .returns<TodayAppointment[]>(),
  );
}
