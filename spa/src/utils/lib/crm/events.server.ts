import { createClient } from "@supabase/supabase-js";
import { QueryExecutor, withTransaction } from "../helper";
import { CreateEvent, parseEvent, Replacement, replacementSchema, SaveResult } from "./contracts";

// Get the subject from Auth, never the request body. All queries use the same
// checked-out connection and COMMIT/ROLLBACK clears the transaction-local claim.
async function asStaff<T>(token: string, operation: (db: QueryExecutor) => Promise<T>) {
  if (!token) throw new Error("staff_access_denied");
  const auth = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user || data.user.is_anonymous) throw new Error("staff_access_denied");
  const claims = JSON.stringify({ sub: data.user.id });
  return withTransaction(async (db) => {
    await db.query("select set_config('request.jwt.claims',$1,true)", [claims]);
    await db.query("select crm_private.require_active(public.crm_current_staff_id())");
    return operation(db);
  });
}

export function createEvent(token: string, input: CreateEvent): Promise<SaveResult> {
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.create_event($1) as saved", [
      JSON.stringify(parseEvent(input)),
    ]);
    return result.rows[0].saved;
  });
}

export function editNotes(
  token: string,
  eventId: string,
  revision: number,
  notes: string | null,
): Promise<number> {
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.edit_notes($1,$2,$3) as revision", [
      eventId,
      revision,
      notes,
    ]);
    return result.rows[0].revision;
  });
}

export function completeFollowUp(
  token: string,
  eventId: string,
  workId: string,
  next?: Replacement,
): Promise<string | null> {
  return asStaff(token, async (db) => {
    const replacement = next === undefined ? null : replacementSchema.validateSync(next, { strict: true });
    const result = await db.query("select crm_private.complete_follow_up($1,$2,$3) as next_id", [
      eventId,
      workId,
      replacement,
    ]);
    return result.rows[0].next_id;
  });
}
