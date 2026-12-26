import { LOSS_KINDS, LOSS_TITLES, type LossSummary } from "./outcomes";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CrmRows } from "./database.types";
import { assertCurrentStaff, completeFunctions, type FunctionPage } from "./reads";
import { effectiveStage } from "./stages";
import { knownMonth } from "./functionDate";
import { projectVisits, selectVisitCounts, type VisitCounts } from "./visits";
import { orderFunctions } from "./functions";

export type EventIndicators = {
  quoteCount: number;
  quoteNeedsReview?: boolean;
  visit: { completed: number; scheduled: boolean } | null;
  ownerPhotoUrl: string | null;
};

type FunctionSummary = Pick<CrmRows["crm_functions"], "name" | "event_date" | "position"> & {
  event_month?: string | null;
  start_time?: string | null;
};
type Summary = Pick<CrmRows["crm_events"], "id" | "stage" | "owner_staff_id"> & {
  manual_stage_unknown?: boolean;
  booking_review?: boolean;
  owner: { display_name: string };
  contacts: { person: { full_name: string } }[];
  functions: FunctionSummary[];
};
type TimelineRecord = Summary & FunctionPage<FunctionSummary> & Pick<CrmRows["crm_events"], "current_quote_version_id" | "quote_needs_review"> & VisitCounts & {
  offers: { count: number }[];
  booking_stage?: string | null;
  losses?: LossSummary[];
};
export type TimelineEvent = Summary & EventIndicators & { lossReason?: string };

const functionFields = "functions:crm_functions(position,name,event_date,event_month,start_time)";

// Page by immutable identity. Dates and primary contacts can change while scrolling.
// Only embed the latest loss label. Keep private notes and quote terms off the list.
export async function listTimeline(client: SupabaseClient, staffId: string, signal?: AbortSignal): Promise<TimelineEvent[]> {
  const rows: TimelineEvent[] = [];
  for (;;) {
    signal?.throwIfAborted();
    let query = selectVisitCounts(client, `
      id, revision, stage, booking_stage, manual_stage_unknown, booking_review, current_quote_version_id, quote_needs_review, offers:crm_quote_versions!crm_quote_event(count), owner_staff_id, owner:crm_staff!owner_staff_id(display_name),
      contacts:crm_event_contacts(person:crm_people(full_name)),
      ${functionFields}, function_total:crm_functions(count),
      losses:crm_event_history(kind,reason:details->>reason)
    `)
      .eq("contacts.is_primary", true)
      .not("offers.title", "is", null)
      .is("offers.previous_version_id", null)
      .in("losses.kind", LOSS_KINDS)
      .eq("losses.details->>stage", "lost")
      .order("details->revision", { referencedTable: "losses", ascending: false })
      .limit(1, { referencedTable: "losses" })
      .order("position", { referencedTable: "functions" })
      .order("id")
      .limit(250);
    if (rows.length) query = query.gt("id", rows[rows.length - 1].id);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query.returns<TimelineRecord[]>();
    if (error) throw error;
    if (!data.length) break;
    for (const row of data) {
      await completeFunctions(client, row, functionFields, { signal, staffId });
      const { booking_stage, current_quote_version_id, quote_needs_review, offers, crm_visits, plans, losses,
        function_total: _total, revision: _revision, ...event } = row;
      if (!event.owner || !event.contacts[0]?.person || !event.functions.length)
        throw new Error("Incomplete event");
      const loss = event.stage === "lost" ? losses?.[0] : undefined;
      rows.push({
        lossReason: loss?.kind === "no_response" ? LOSS_TITLES.no_response : loss?.reason ?? undefined,
        ...event,
        stage: effectiveStage({ ...event, booking_stage }),
        quoteCount: offers[0].count + (current_quote_version_id ? 1 : 0),
        quoteNeedsReview: quote_needs_review,
        ownerPhotoUrl: null,
        visit: projectVisits({ crm_visits, plans }),
      });
    }
  }
  signal?.throwIfAborted();
  await assertCurrentStaff(client, staffId);
  return rows;
}

function orderedFunctions(items: FunctionSummary[]) {
  return orderFunctions([...items].sort((a, b) => a.position - b.position));
}

function mainFunction(items: FunctionSummary[]) {
  return items.find((item) => /^wedding$/i.test(item.name)) ?? items[0];
}

export function describeFunctions(items: FunctionSummary[]) {
  const ordered = orderedFunctions(items);
  const primary = mainFunction(ordered);
  const exact = ordered.every((f) => f.event_date);
  return {
    first: exact ? ordered[0].event_date : null,
    last: exact ? ordered[ordered.length - 1].event_date : null,
    name: primary.name,
    primary,
    count: items.length,
  };
}

export type TimelineRow = TimelineEvent & {
  name: string;
  count: number;
  month: string | null;
  first: string | null;
  last: string | null;
};
export type MonthGroup = {
  key: string;
  month: string | null;
  past: boolean;
  rows: TimelineRow[];
};

// The display anchor belongs to the inquiry, even when a different sibling
// matched a filter. Month-only answers stay upcoming through the last India day.
function timelineRow(event: TimelineEvent, today: string) {
  const ordered = orderedFunctions(event.functions);
  const upcoming = ordered.filter((f) =>
    f.event_date ? f.event_date >= today : f.event_month && f.event_month >= today.slice(0, 7),
  );
  const undecided = ordered.filter((f) => !knownMonth(f));
  const waiting = event.stage !== "lost" && undecided.length;
  const visible = upcoming.length ? upcoming : waiting ? undecided : ordered;
  const anchor = visible[0];
  const month = knownMonth(anchor);
  const first = anchor.event_date;
  const allExact = ordered.every((item) => item.event_date);
  // A day range is meaningful only if every function has a day. A mixed
  // event gets the day of its anchor, never a later month's day.
  const last = allExact ? visible[visible.length - 1].event_date : first;
  const name = allExact ? mainFunction(visible).name : anchor.name;
  const row = { ...event, count: ordered.length, name, month, first, last };
  return { row, past: !!month && !upcoming.length };
}

export function groupEvents(events: TimelineEvent[], today: string): MonthGroup[] {
  const groups = new Map<string, MonthGroup>();
  for (const event of events) {
    const { row, past } = timelineRow(event, today);
    const { month } = row;
    const key = month ? (past ? "past-" : "") + month : "pending";
    const group = groups.get(key) ?? { key, month, past, rows: [] as TimelineRow[] };
    group.rows.push(row);
    groups.set(key, group);
  }
  for (const group of Array.from(groups.values())) {
    group.rows.sort((a, b) =>
      Number(!a.first) - Number(!b.first) ||
      (a.first ?? "").localeCompare(b.first ?? "") ||
      a.id.localeCompare(b.id),
    );
  }
  return Array.from(groups.values()).sort((a, b) => {
    if (a.past !== b.past) return a.past ? 1 : -1;
    if (!a.month || !b.month) return Number(!a.month) - Number(!b.month);
    return a.past ? b.month.localeCompare(a.month) : a.month.localeCompare(b.month);
  });
}
