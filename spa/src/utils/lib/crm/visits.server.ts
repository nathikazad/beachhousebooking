import { asStaff } from "./events.server";
import { parseVisit, type VisitResult } from "./visits";

export async function logVisit(token: string, input: unknown): Promise<VisitResult> {
  const visit = parseVisit(input, new Date());
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.record_visit($1,$2,$3,$4) as saved", [
      visit.event_id,
      visit.request_id,
      visit.visited_at,
      visit.note,
    ]);
    return result.rows[0].saved;
  });
}
