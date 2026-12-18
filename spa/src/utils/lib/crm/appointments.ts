import type { SupabaseClient } from "@supabase/supabase-js";
import { openAppointments, visitTimestamp, visitNote } from "./visits";
import { mixed, number, object, string, ValidationError } from "yup";
import { CrmInputError, OPEN_STAGES } from "./contracts";
import type { CrmRows } from "./database.types";
import { completeTodayFunctions, dayEnd, india, todayEventFields, type TodayContext, type TodayPage } from "./today";

const id = string().uuid().required();
const common = { event_id: id, request_id: id, note: visitNote };
const existing = { appointment_id: id, version: number().integer().positive().max(2147483647).required() };
const schedule = object({
  ...common,
  operation: mixed<"schedule">().oneOf(["schedule"]).required(),
  scheduled_at: visitTimestamp,
})
  .noUnknown()
  .required();
const edit = object({
  ...common,
  ...existing,
  operation: mixed<"edit">().oneOf(["edit"]).required(),
  scheduled_at: visitTimestamp,
})
  .noUnknown()
  .required();
const complete = object({
  ...common,
  ...existing,
  operation: mixed<"complete">().oneOf(["complete"]).required(),
  visited_at: visitTimestamp,
})
  .noUnknown()
  .required();

// Deleting a plan carries no time, and its note is always null.
const remove = object({
  event_id: id,
  request_id: id,
  note: string().nullable().defined().oneOf([null]),
  ...existing,
  operation: mixed<"delete">().oneOf(["delete"]).required(),
})
  .noUnknown()
  .required();

// Validate shape here. Only the locked write can tell a past plan from a retry.
export function parseAppointment(input: unknown) {
  if (!input || typeof input !== "object" || !("operation" in input)) throw new CrmInputError("operation");
  const schemas = { complete, edit, delete: remove, schedule } as const;
  const schema = schemas[input.operation as keyof typeof schemas] ?? schedule;
  try {
    const value = schema.validateSync(input, { strict: true });
    return { ...value, note: "note" in value ? value.note?.trim() || null : null };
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
  event: TodayContext;
};

type Cursor = Pick<Plan, "id" | "scheduled_at">;
async function openPlans<T extends Cursor>(
  client: SupabaseClient,
  fields: string,
  filter: (query: ReturnType<typeof planQuery>) => void,
  signal?: AbortSignal,
) {
  const rows = new Map<string, T>();
  let cursor: Cursor | undefined;
  for (;;) {
    const query = planQuery(client, fields);
    filter(query);
    if (cursor)
      query.or(
        `scheduled_at.gt.${cursor.scheduled_at},and(scheduled_at.eq.${cursor.scheduled_at},id.gt.${cursor.id})`,
      );
    if (signal) query.abortSignal(signal);
    const { data, error, count } = await query.returns<T[]>();
    if (error) throw error;
    if (count && !data.length) throw Error("Incomplete appointments");
    for (const row of data) rows.set(row.id, row);
    if (count === null ? data.length < 500 : data.length >= count) return Array.from(rows.values());
    cursor = data[data.length - 1];
  }
}
function planQuery(client: SupabaseClient, fields: string) {
  return openAppointments(client.from("crm_visit_appointments").select(fields, { count: "exact" }))
    .order("scheduled_at")
    .order("id")
    .limit(500);
}
export function readAppointments(client: SupabaseClient, eventId: string, signal?: AbortSignal) {
  return openPlans<Appointment>(
    client,
    "id,scheduled_at,version,note,scheduler:crm_staff!scheduled_by(display_name)",
    (query) => query.eq("event_id", eventId),
    signal,
  );
}

export async function listOwnerAppointments(client: SupabaseClient, staffId: string, now: Date): Promise<TodayAppointment[]> {
  const startOfDay = india(now).startOf("day");
  const rows = await openPlans<TodayAppointment & TodayPage>(
    client,
    `id,event_id,scheduled_at,note,${todayEventFields}`,
    (query) =>
      query
        .eq("event.owner_staff_id", staffId)
        .in("event.stage", OPEN_STAGES)
        .eq("event.contacts.is_primary", true)
        .order("position", { referencedTable: "event.functions" })
        .gte("scheduled_at", startOfDay.toISOString())
        .lt("scheduled_at", new Date(dayEnd(now)).toISOString()),
  );
  await completeTodayFunctions(client, staffId, rows);
  return rows.map(({ event: { contacts, functions }, ...row }) => ({ ...row, event: { contacts, functions } }));
}
