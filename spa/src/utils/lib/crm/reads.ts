import { repLabels } from "./labels";
import { LOSS_KINDS, type Loss, type SentPrice } from "./outcomes";
import { quoteBook, type SavedPackage } from "./quoteHistory";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CrmRows } from "./database.types";
import { normalizePhone } from "./contracts";

type Staff = CrmRows["crm_staff"];
export async function getCurrentStaff(client: SupabaseClient): Promise<Staff | null> {
  const { data, error } = await client.rpc("crm_current_staff").maybeSingle<Staff>();
  if (error) throw error;
  return data;
}

// RLS may end a paged read early instead of returning a permission error.
export async function assertCurrentStaff(client: SupabaseClient, staffId: string) {
  if ((await getCurrentStaff(client))?.id !== staffId)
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
  sentPrice?: SentPrice;
  loss?: Loss;
  owner: Pick<Staff, "display_name">;
  contacts: (CrmRows["crm_event_contacts"] & { person: CrmRows["crm_people"] })[];
  functions: (CrmRows["crm_functions"] & { choices: CrmRows["crm_function_choices"] | null; stays: CrmRows["crm_stays"][] })[];
  packages: SavedPackage[];
  quotes?: ReturnType<typeof quoteBook>;
  follow_ups: (CrmRows["crm_follow_ups"] & { assignee: Pick<Staff, "display_name"> })[];
};

const packageFields =
  "packages:crm_quote_options(id,versions:crm_quote_versions(*,actor:crm_staff(display_name)),version_total:crm_quote_versions(count))";
type PackagePage = SavedPackage & { version_total: { count: number }[] };

type FunctionPage = EventRecord["functions"][number] & { stay_total: { count: number }[] };

type Counts = {
  sent: SentPrice[];
  losses: (Omit<Loss, "actor"> & { actor_staff_id: string })[];
  package_total: { count: number }[];
  contact_total: { count: number }[];
  work_total: { count: number }[];
};

export async function getEvent(client: SupabaseClient, id: string, signal?: AbortSignal): Promise<EventRecord | null> {
  const query = client
    .from("crm_events")
    .select(
      `
    *, owner:crm_staff!owner_staff_id(display_name), contacts:crm_event_contacts(*,person:crm_people(*)),
    sent:crm_event_history(id,amount_paise:details->amount_paise,gst:details->snapshot->>gst),
    losses:crm_event_history(id,kind,previous_stage:details->>previous_stage,
      owner_staff_id:details->>owner_staff_id,reason:details->>reason,note:details->>note,
      amount_paise:details->amount_paise,gst:details->>gst,occurred_at,actor_staff_id),
    functions:crm_functions(*,stays:crm_stays(*),stay_total:crm_stays(count),choices:crm_function_choices(function_id,venues,dj,kitchen,valet,beach_setup,stay_requested,service_notes)),
    ${packageFields}, package_total:crm_quote_options(count),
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
    .order("position", { referencedTable: "functions.stays" })
    .order("position", { referencedTable: "packages" })
    .order("version", { referencedTable: "packages.versions" })
    .limit(100, { referencedTable: "packages.versions" })
    .order("due_at", { referencedTable: "follow_ups" })
    .order("id", { referencedTable: "follow_ups" })
    .limit(100, { referencedTable: "follow_ups" });
  if (signal) query.abortSignal(signal);
  const { data, error } = await query.maybeSingle<Omit<EventRecord, "packages" | "functions"> & Counts & { packages: PackagePage[]; functions: FunctionPage[] }>();
  if (error) throw error;
  if (!data) return null;
  const { sent, losses, contact_total, work_total, package_total, packages, functions, ...record } = data;
  // An embedded list can stop at the API row limit. Never show an incomplete
  // set of transfer choices or reminders, or splice two revisions together.
  while (record.contacts.length < contact_total[0].count || record.follow_ups.length < work_total[0].count) {
    const page = client
      .from("crm_events")
      .select(
        "contacts:crm_event_contacts(*,person:crm_people(*)),follow_ups:crm_follow_ups(*,assignee:crm_staff!assignee_staff_id(display_name))",
      )
      .eq("id", id)
      .eq("revision", record.revision)
      .order("is_primary", { referencedTable: "contacts", ascending: false })
      .order("id", { referencedTable: "contacts" })
      .order("due_at", { referencedTable: "follow_ups" })
      .order("id", { referencedTable: "follow_ups" });
    for (const list of ["contacts", "follow_ups"] as const) {
      const offset = record[list].length;
      page.range(offset, offset + 499, { referencedTable: list });
    }
    if (signal) page.abortSignal(signal);
    const next = await page.maybeSingle<Pick<EventRecord, "contacts" | "follow_ups">>();
    if (next.error) throw next.error;
    if (!next.data || (!next.data.contacts.length && !next.data.follow_ups.length))
      throw Error("Incomplete event. Reload to see the latest contacts and follow-ups.");
    record.contacts.push(...next.data.contacts);
    record.follow_ups.push(...next.data.follow_ups);
  }
  // A function edit replaces its entire stay list. Never offer an incomplete
  // draft for editing if PostgREST capped the embedded rows.
  for (const fn of functions) {
    while (fn.stays.length < fn.stay_total[0].count) {
      const page = client.from("crm_events")
        .select("functions:crm_functions(id,stays:crm_stays(*))")
        .eq("id", id)
        .eq("revision", record.revision)
        .eq("functions.id", fn.id)
        .order("position", { referencedTable: "functions.stays" })
        .range(fn.stays.length, fn.stays.length + 499, { referencedTable: "functions.stays" });
      if (signal) page.abortSignal(signal);
      const next = await page.maybeSingle<Pick<EventRecord, "functions">>();
      if (next.error) throw next.error;
      const row = next.data?.functions[0];
      if (row?.id !== fn.id || !row.stays.length) throw Error("Incomplete stays. Reload the event.");
      fn.stays.push(...row.stays);
    }
  }
  // The same cap applies independently to options and their nested versions.
  // Load long histories in batches across all packages on the same revision.
  const incomplete = () => Error("Incomplete quotes. Reload to see the latest terms.");
  async function packagePage(offset: number, versionOffset: number) {
    const page = client
      .from("crm_events")
      .select(packageFields)
      .eq("id", id)
      .eq("revision", record.revision)
      .order("position", { referencedTable: "packages" })
      .order("version", { referencedTable: "packages.versions" })
      .range(offset, offset + 499, { referencedTable: "packages" })
      .range(versionOffset, versionOffset + 499, { referencedTable: "packages.versions" });
    if (signal) page.abortSignal(signal);
    const next = await page.maybeSingle<{ packages: PackagePage[] }>();
    if (next.error) throw next.error;
    if (!next.data?.packages.length) throw incomplete();
    return next.data.packages;
  }
  while (packages.length < package_total[0].count) {
    packages.push(...await packagePage(packages.length, 0));
  }
  for (let i = 0; i < packages.length; i++) {
    const item = packages[i];
    while (item.versions.length < item.version_total[0].count) {
      const offset = item.versions.length;
      const page = await packagePage(i, offset);
      page.forEach((row, j) => {
        const target = packages[i + j];
        if (target?.id !== row.id) throw incomplete();
        if (target.versions.length === offset) target.versions.push(...row.versions);
      });
      if (item.versions.length === offset) throw incomplete();
    }
  }
  const complete = packages.map(({ id, versions }) => ({ id, versions }));
  let loss: Loss | undefined;
  if (record.stage === "lost" && losses?.[0]) {
    const { actor_staff_id, ...decision } = losses[0];
    const display_name = (await readStaffNames(client, signal)).get(actor_staff_id);
    if (!display_name) throw Error("Missing loss attribution");
    loss = { ...decision, actor: { display_name } };
  }
  return {
    ...record,
    sentPrice: record.stage === "quote_sent" ? sent?.[0] : undefined,
    loss,
    functions: functions.map(({ stay_total, ...fn }) => fn),
    packages: complete,
    quotes: quoteBook(complete, record.current_quote_version_id),
  };
}
