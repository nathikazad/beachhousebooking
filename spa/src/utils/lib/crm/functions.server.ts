import { parseFunctionChange } from "./contracts";
import { ended } from "./bookingLinks";
import { readCoverage, type EventState } from "./bookingCoverage.server";
import { coverageLog, projectBookings, bookingSummary } from "./reservationProjection.server";
import { asStaff } from "./events.server";

export async function changeFunction(token: string, input: unknown): Promise<number> {
  const change = parseFunctionChange(input);
  return asStaff(token, async (db) => {
    const { eventId, revision } = change;
    const {
      rows: [event],
    }: { rows: EventState[] } = await db.query(
      `select stage,revision,booking_stage,fully_confirmed,booking_review,held_count,confirmed_count,
       public.crm_current_staff_id() as actor from public.crm_events where id=$1 and revision=$2 and exists (
       select from crm_private.booking_coverage where event_id=$1 and retired_at is null)
       for no key update`,
      [eventId, revision],
    );
    // A verified cancellation can free a schedule. Missing records never do.
    // The SQL guard still rejects edits or deletion of a live schedule.
    if (event && "functionId" in change) {
      const coverage = await readCoverage(db, eventId, event, true);
      if (change.action === "delete") {
        const remaining = coverage.functions.length - 1;
        const summary = bookingSummary(coverage.links, coverage.functions.length);
        if (remaining > 0 && summary?.confirmed === remaining && event.confirmed_count !== remaining)
          throw Object.assign(new Error("Review newly confirmed functions"), {
            code: "CR003",
          });
      }
      for (const link of coverage.links) {
        if (link.current.includes(change.functionId) && ended(link)) {
          await coverageLog(db, eventId, null, revision + 1).retire(link, link.current);
        }
      }
    }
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
    const next = result.rows[0].revision;
    // Removing the last open sibling can complete confirmation. Adding one
    // can end it. Neither operation turns a hold into a confirmation.
    if (event)
      await projectBookings(
        db,
        eventId,
        event,
        await readCoverage(db, eventId, event, true),
        next,
        event.actor,
        [],
        change.action === "edit",
      );
    return next;
  });
}
