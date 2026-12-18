import { repLabels } from "./labels";
import { LOSS_KINDS, type Loss, type SentPrice } from "./outcomes";
import { currentQuote, type QuoteVersion } from "./quoteHistory";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CrmRows } from "./database.types";
import { effectiveStage } from "./stages";
import { normalizePhone } from "./contracts";

type Staff = CrmRows["crm_staff"];
export async function getCurrentStaff(client: SupabaseClient): Promise<Staff | null> {
  const { data, error } = await client.rpc("crm_current_staff").maybeSingle<Staff>();
  if (error) throw error;
  return data;
}

// RLS may end a paged read early instead of returning a permission error.
export async function assertCurrentStaff(client: SupabaseClient, staffId?: string) {
  const current = await getCurrentStaff(client);
  if (!current?.id || (staffId !== undefined && current.id !== staffId))
    throw Object.assign(new Error("Staff access changed"), { code: "42501" });
}

export async function readEventRevision(client: SupabaseClient, eventId: string, signal: AbortSignal) {
  const { data, error } = await client
    .from("crm_events")
    .select("revision")
    .eq("id", eventId)
    .abortSignal(signal)
    .maybeSingle<{ revision: number }>();
  if (error) throw error;
  if (!data) throw Object.assign(new Error("Event unavailable"), { code: "42501" });
  return data.revision;
}

export async function findSubmission(client: SupabaseClient, requestId: string): Promise<string | null> {
  const { data, error } = await client.rpc("crm_find_submission", { submission: requestId });
  if (error) throw error;
  return data;
}

export async function listActiveStaff(client: SupabaseClient): Promise<Staff[]> {
  const staff: Staff[] = [];
  for (;;) {
    // The server may cap a page below the requested size. Advance by the
    // actual rows returned, with a stable tie-breaker for duplicate names.
    const { data, count, error } = await client
      .from("crm_staff")
      .select("*", { count: "exact" })
      .eq("active", true)
      .order("display_name")
      .order("id")
      .range(staff.length, staff.length + 99);
    if (error) throw error;
    staff.push(...data);
    if (!data.length || (count !== null && staff.length >= count)) return staff;
  }
}

export async function readStaffNames(client: SupabaseClient, signal?: AbortSignal) {
  // Include inactive colleagues. Their entries still belong to them.
  const team: Pick<Staff, "id" | "display_name">[] = [];
  for (let offset = 0; ; ) {
    signal?.throwIfAborted();
    const query = client
      .from("crm_staff")
      .select("id, display_name", { count: "exact" })
      .order("id")
      .range(offset, offset + 99);
    if (signal) query.abortSignal(signal);
    const { data, count, error } = await query;
    if (error) throw error;
    team.push(...data);
    offset += data.length;
    if (!data.length || (count !== null && offset >= count)) break;
  }
  signal?.throwIfAborted();
  const label = repLabels(team);
  return new Map(team.map(({ id }) => [id, label(id)]));
}

export async function findPeopleByPhone(
  client: SupabaseClient,
  phone: string,
): Promise<CrmRows["crm_people"][]> {
  const { data, error } = await client.from("crm_people").select("*").eq("phone_e164", normalizePhone(phone));
  if (error) throw error;
  return data;
}

export type EventRecord = CrmRows["crm_events"] & {
  bookingUnverified?: boolean;
  sentPrice?: SentPrice;
  loss?: Loss;
  owner: Pick<Staff, "display_name"> & { active?: boolean };
  contacts: (CrmRows["crm_event_contacts"] & { person: CrmRows["crm_people"] })[];
  functions: (CrmRows["crm_functions"] & { choices: CrmRows["crm_function_choices"] | null })[];
  previous_quotes: QuoteVersion[];
  quote?: ReturnType<typeof currentQuote>;
  follow_ups: (CrmRows["crm_follow_ups"] & { assignee: Pick<Staff, "display_name"> })[];
};

// There are two relationships to versions. Follow event ownership to
// fetch the full history, even when the current pointer references an older row.
const versionFields = "versions:crm_quote_versions!crm_quote_event(*,actor:crm_staff(display_name))";
type Page = Pick<EventRecord, "contacts" | "follow_ups"> & { versions: QuoteVersion[] };

export type FunctionPage<T> = {
  id: string;
  revision: number;
  functions: T[];
  function_total: { count: number }[];
};

// A status may occur only beyond the embedded row limit. Continue at the
// same event revision in insertion order before filtering or opening it.
export async function completeFunctions<T>(
  client: SupabaseClient,
  event: FunctionPage<T>,
  fields: string,
  { signal, staffId }: { signal?: AbortSignal; staffId?: string } = {},
) {
  const total = event.function_total[0].count;
  const { functions } = event;
  while (functions.length < total) {
    signal?.throwIfAborted();
    const query = client
      .from("crm_events")
      .select(fields)
      .eq("id", event.id)
      .eq("revision", event.revision)
      .order("position", { referencedTable: "functions" })
      .range(functions.length, functions.length + 249, { referencedTable: "functions" });
    if (signal) query.abortSignal(signal);
    const { data, error } = await query.maybeSingle<{ functions: T[] }>();
    if (error) throw error;
    if (!data?.functions.length) {
      // A missing revision may also mean RLS has just hidden the event.
      signal?.throwIfAborted();
      await assertCurrentStaff(client, staffId);
      throw Error("Incomplete event. Reload to see the latest details.");
    }
    functions.push(...data.functions);
  }
}

const functionFields = "functions:crm_functions(*,choices:crm_function_choices(function_id,venues,dj,kitchen,valet,beach_setup,stay_requested))";
type Counts = {
  sent: SentPrice[];
  losses: (Omit<Loss, "actor"> & { actor_staff_id: string })[];
  function_total: { count: number }[];
  version_total: { count: number }[];
  contact_total: { count: number }[];
  work_total: { count: number }[];
};

export async function getEvent(
  client: SupabaseClient,
  id: string,
  signal?: AbortSignal,
): Promise<EventRecord | null> {
  const query = client
    .from("crm_events")
    .select(
      `
    *, owner:crm_staff!owner_staff_id(display_name,active), contacts:crm_event_contacts(*,person:crm_people(*)),
    sent:crm_event_history(id,amount_paise:details->amount_paise,gst:details->snapshot->>gst),
    losses:crm_event_history(id,kind,previous_stage:details->>previous_stage,
      owner_staff_id:details->>owner_staff_id,reason:details->>reason,note:details->>note,
      amount_paise:details->amount_paise,gst:details->>gst,occurred_at,actor_staff_id),
    ${functionFields}, function_total:crm_functions(count),
    ${versionFields}, version_total:crm_quote_versions!crm_quote_event(count),
    follow_ups:crm_follow_ups(*,assignee:crm_staff!assignee_staff_id(display_name)),
    contact_total:crm_event_contacts(count), work_total:crm_follow_ups(count)
  `,
    )
    .eq("id", id)
    // Keep both summaries on this event revision. JSON numbers order numerically with ->.
    .eq("sent.kind", "quote_sent")
    .order("details->revision", { referencedTable: "sent", ascending: false })
    .limit(1, { referencedTable: "sent" })
    .in("losses.kind", LOSS_KINDS)
    .eq("losses.details->>stage", "lost")
    .order("details->revision", { referencedTable: "losses", ascending: false })
    .limit(1, { referencedTable: "losses" })
    .order("is_primary", { referencedTable: "contacts", ascending: false })
    .order("id", { referencedTable: "contacts" })
    .order("position", { referencedTable: "functions" })
    .order("created_at", { referencedTable: "versions", ascending: false })
    .order("id", { referencedTable: "versions" })
    .limit(100, { referencedTable: "versions" })
    .order("due_at", { referencedTable: "follow_ups" })
    .order("id", { referencedTable: "follow_ups" })
    .limit(100, { referencedTable: "follow_ups" });
  if (signal) query.abortSignal(signal);
  const { data, error } = await query.maybeSingle<
    Omit<EventRecord, "previous_quotes" | "quote"> & Counts & Page
  >();
  if (error) throw error;
  if (!data) return null;
  await completeFunctions(client, data, functionFields, { signal });
  const { sent, losses, contact_total, work_total, version_total, function_total: _total, versions, ...record } = data;
  // Embedded lists can stop at the API row limit. Never splice two event
  // revisions together or offer an incomplete quote for editing.
  while (
    record.contacts.length < contact_total[0].count ||
    record.follow_ups.length < work_total[0].count ||
    versions.length < version_total[0].count
  ) {
    const page = client
      .from("crm_events")
      .select(
        `contacts:crm_event_contacts(*,person:crm_people(*)),follow_ups:crm_follow_ups(*,assignee:crm_staff!assignee_staff_id(display_name)),${versionFields}`,
      )
      .eq("id", id)
      .eq("revision", record.revision)
      .order("is_primary", { referencedTable: "contacts", ascending: false })
      .order("id", { referencedTable: "contacts" })
      .order("due_at", { referencedTable: "follow_ups" })
      .order("id", { referencedTable: "follow_ups" })
      .order("created_at", { referencedTable: "versions", ascending: false })
      .order("id", { referencedTable: "versions" });
    for (const list of ["contacts", "follow_ups", "versions"] as const) {
      const offset = list === "versions" ? versions.length : record[list].length;
      page.range(offset, offset + 499, { referencedTable: list });
    }
    if (signal) page.abortSignal(signal);
    const next = await page.maybeSingle<Page>();
    if (next.error) throw next.error;
    if (
      !next.data ||
      (!next.data.contacts.length && !next.data.follow_ups.length && !next.data.versions.length)
    )
      throw Error("Incomplete event. Reload to see the latest details.");
    record.contacts.push(...next.data.contacts);
    record.follow_ups.push(...next.data.follow_ups);
    versions.push(...next.data.versions);
  }
  // Count and page the same snapshot before hiding tombstones.
  record.follow_ups = record.follow_ups.filter(row => !row.deleted_at);
  let loss: Loss | undefined;
  if (record.stage === "lost" && losses?.[0]) {
    const { actor_staff_id, ...decision } = losses[0];
    const display_name = (await readStaffNames(client, signal)).get(actor_staff_id);
    if (!display_name) throw Error("Missing loss attribution");
    loss = { ...decision, actor: { display_name } };
  }
  return {
    ...record,
    stage: effectiveStage(record),
    sentPrice: record.stage === "quote_sent" ? sent?.[0] : undefined,
    loss,
    previous_quotes: versions.filter((v) => v.id !== record.current_quote_version_id),
    quote: currentQuote(versions, record.current_quote_version_id, record.estimate_paise),
  };
}
