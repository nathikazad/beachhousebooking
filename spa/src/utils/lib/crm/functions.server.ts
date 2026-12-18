import type { QueryExecutor } from "../helper";
import { isOpenStage, parseFunctionChange, type FunctionChange } from "./contracts";
import { ended } from "./bookingLinks";
import { readCoverage, reservations } from "./bookingCoverage.server";
import { lastUncovered } from "./reservationReview.server";
import { coverageLog } from "./reservationChanges.server";
import { asStaff } from "./events.server";

// The schedule guard protects current links, including old ones. Retire a
// cancelled link only alongside an actual edit on an open inquiry after
// proving Booking has removed its inventory. A restored hold stays protected.
async function checkSchedule(db: QueryExecutor, change: FunctionChange) {
  if (change.action !== "edit" && change.action !== "delete") return;
  const { eventId, functionId, revision } = change;
  if (change.action === "delete") {
    // An older client cannot silently bypass the reviewed conversion. Check
    // under the same event and ordered reservation locks used for holds.
    const {
      rows: [event],
    } = await db.query(
      `select stage,revision,public.crm_current_staff_id() as actor
       from public.crm_events where id=$1 and revision=$2 and exists (
         select 1 from crm_private.booking_coverage where event_id=$1 and retired_at is null)
       for no key update`,
      [eventId, revision],
    );
    if (!event || !isOpenStage(event.stage)) return;
    const coverage = await readCoverage(db, eventId, event, true);
    if (lastUncovered(event, coverage) === functionId)
      throw Object.assign(new Error("review_required"), { code: "CR003" });
    for (const link of coverage.links) {
      if (link.current.includes(functionId) && ended(link)) {
        await coverageLog(db, eventId, event.actor, revision + 1).retire(link, [functionId]);
      }
    }
    return;
  }
  const {
    rows: [row],
  } = await db.query(
    `select c.booking_id::text as id, e.stage, public.crm_current_staff_id() as actor
       from public.crm_events e join crm_private.booking_coverage c on c.event_id=e.id
       join public.crm_functions f on f.id=c.function_id
       left join public.crm_function_choices v on v.function_id=f.id
       where e.id=$1 and e.revision=$2 and f.id=$3 and c.retired_at is null and (
         (f.name,f.event_date,f.start_time,f.end_time) is distinct from
           ($4::jsonb->>'name',($4->>'event_date')::date,($4->>'start_time')::time,($4->>'end_time')::time)
         or ($4 ? 'event_month' and f.event_month is distinct from $4->>'event_month')
         or ($4 ? 'choices' and coalesce(to_jsonb(v.venues),'[]') is distinct from $4#>'{choices,venues}'))
       for no key update of e`,
    [eventId, revision, functionId, change.value],
  );
  if (!row || !isOpenStage(row.stage)) return;
  const booking = (await reservations(db, [row.id], true)).get(row.id) ?? null;
  if (ended({ booking })) {
    await coverageLog(db, eventId, row.actor, revision + 1).retire({ id: row.id, booking }, [functionId]);
  }
}

export async function changeFunction(token: string, input: unknown): Promise<number> {
  const change = parseFunctionChange(input);
  return asStaff(token, async (db) => {
    await checkSchedule(db, change);
    const result = await db.query(
      "select crm_private.change_function_with_choices($1,$2,$3,$4,$5) as revision",
      [
        change.eventId,
        change.revision,
        change.action,
        "functionId" in change ? change.functionId : null,
        "value" in change ? change.value : null,
      ],
    );
    return result.rows[0].revision;
  });
}
