import { LOSS_KINDS, LOSS_TITLES, type LossSummary } from "./outcomes";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CrmRows } from "./database.types";
import { assertCurrentStaff } from "./reads";
import { effectiveEstimate } from "./pricing";
import { projectVisits, selectVisitCounts, type VisitCounts } from "./visits";
import { orderFunctions } from "./functions";

export type EventIndicators = {
  estimatePaise: number | null;
  quoteNeedsReview?: boolean;
  visit: { completed: number; scheduled: boolean } | null;
  ownerPhotoUrl: string | null;
};

export const unknownIndicators: EventIndicators = {
  estimatePaise: null,
  visit: null,
  ownerPhotoUrl: null,
};

type FunctionSummary = Pick<CrmRows["crm_functions"], "name" | "event_date" | "position"> & {
  start_time?: string | null;
};
type Summary = Pick<CrmRows["crm_events"], "id" | "stage" | "owner_staff_id"> & {
  owner: { display_name: string };
  contacts: { person: { full_name: string } }[];
  functions: FunctionSummary[];
};
type TimelineRecord = Summary & Pick<CrmRows["crm_events"], "estimate_paise" | "quote_needs_review"> & VisitCounts & {
  losses?: LossSummary[];
};
export type TimelineEvent = Summary & EventIndicators & { lossReason?: string };

// Page by immutable identity. Dates and primary contacts can change while scrolling.
// Only embed the latest loss label. Keep private notes and quote terms off the list.
export async function listTimeline(client: SupabaseClient, staffId: string, signal?: AbortSignal): Promise<TimelineEvent[]> {
  const rows: TimelineEvent[] = [];
  for (;;) {
    signal?.throwIfAborted();
    let query = selectVisitCounts(client, `
      id, stage, estimate_paise, quote_needs_review, owner_staff_id, owner:crm_staff!owner_staff_id(display_name),
      contacts:crm_event_contacts(person:crm_people(full_name)),
      functions:crm_functions(position,name,event_date,start_time),
      losses:crm_event_history(kind,reason:details->>reason)
    `)
      .eq("contacts.is_primary", true)
      .in("losses.kind", LOSS_KINDS)
      .eq("losses.details->>stage", "lost")
      .order("details->revision", { referencedTable: "losses", ascending: false })
      .limit(1, { referencedTable: "losses" })
      .order("event_date", { referencedTable: "functions", nullsFirst: false })
      .order("position", { referencedTable: "functions" })
      .order("id")
      .limit(250);
    if (rows.length) query = query.gt("id", rows[rows.length - 1].id);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query.returns<TimelineRecord[]>();
    if (error) throw error;
    if (!data.length) break;
    for (const { estimate_paise, quote_needs_review, crm_visits, plans, losses, ...event } of data) {
      if (!event.owner || !event.contacts[0]?.person || !event.functions.length)
        throw new Error("Incomplete event");
      const loss = event.stage === "lost" ? losses?.[0] : undefined;
      rows.push({
        lossReason: loss?.kind === "no_response" ? LOSS_TITLES.no_response : loss?.reason ?? undefined,
        ...event,
        ...unknownIndicators,
        estimatePaise: effectiveEstimate({ estimate_paise }),
        quoteNeedsReview: quote_needs_review,
        visit: projectVisits({ crm_visits, plans }),
      });
    }
  }
  signal?.throwIfAborted();
  await assertCurrentStaff(client, staffId);
  return rows;
}

export function describeFunctions(items: FunctionSummary[]) {
  const ordered = orderFunctions([...items].sort((a, b) => a.position - b.position));
  const dates = ordered.flatMap((item) => (item.event_date ? [item.event_date] : []));
  return {
    first: dates[0] ?? null,
    last: dates[dates.length - 1] ?? null,
    name: ordered.find((item) => /^wedding$/i.test(item.name))?.name ?? ordered[0].name,
    count: items.length,
    partial: dates.length > 0 && dates.length < items.length,
  };
}

export type TimelineRow = TimelineEvent & ReturnType<typeof describeFunctions>;
export type MonthGroup = {
  key: string;
  month: string | null;
  past: boolean;
  rows: TimelineRow[];
};

export function groupEvents(events: TimelineEvent[], today: string): MonthGroup[] {
  const groups = new Map<string, MonthGroup>();
  for (const event of events) {
    const summary = describeFunctions(event.functions);
    const month = summary.first?.slice(0, 7) ?? null;
    const past = !!summary.last && summary.last < today;
    const key = month ? (past ? "past-" : "") + month : "pending";
    const group = groups.get(key) ?? { key, month, past, rows: [] as TimelineRow[] };
    group.rows.push({ ...event, ...summary });
    groups.set(key, group);
  }
  for (const group of Array.from(groups.values())) {
    group.rows.sort((a, b) => (a.first ?? "").localeCompare(b.first ?? "") || a.id.localeCompare(b.id));
  }
  return Array.from(groups.values()).sort((a, b) => {
    if (a.past !== b.past) return a.past ? 1 : -1;
    if (!a.month || !b.month) return Number(!a.month) - Number(!b.month);
    return a.past ? b.month.localeCompare(a.month) : a.month.localeCompare(b.month);
  });
}
