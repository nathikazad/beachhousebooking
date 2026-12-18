import { asStaff } from "./events.server";
import { parseVisit, parseVisitDeletion, type VisitResult } from "./visits";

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

export async function removeVisit(token: string, input: unknown): Promise<{ visit_id: string; replayed: boolean }> {
  const command = parseVisitDeletion(input);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.delete_visit($1) as deleted", [JSON.stringify(command)]);
    return result.rows[0].deleted;
  });
}
