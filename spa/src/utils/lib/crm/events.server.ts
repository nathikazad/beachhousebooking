import { createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { QueryExecutor, withTransaction } from "../helper";
import { parseCompletion, parseEvent, parseNotes, parseProgress, SaveResult } from "./contracts";

type Failure =
  | { kind: "invalid"; path?: string }
  | { kind: "denied" | "changed_retry" | "stale" | "needs_follow_up" | "retry" | "unexpected" };

// Routes should only send this classification to the client. Never serialize
// raw SQL or validation errors (they can include customer input).
export function classifyCrmError(error: unknown): Failure {
  if (!error || typeof error !== "object" || !("code" in error)) return { kind: "unexpected" };
  switch (error.code) {
    case "invalid_input":
      return {
        kind: "invalid",
        path: "path" in error && typeof error.path === "string" ? error.path : undefined,
      };
    case "23502":
    case "23503":
    case "23505":
    case "23514":
    case "22023":
    case "22P02":
    case "22P05":
    case "CR004":
      return { kind: "invalid" };
    case "42501":
      return { kind: "denied" };
    case "CR001":
      return { kind: "needs_follow_up" };
    case "CR002":
      return { kind: "changed_retry" };
    case "CR003":
      return { kind: "stale" };
    case "auth_unavailable":
    case "55P03":
    case "40P01":
    case "40001":
      return { kind: "retry" };
    default:
      return { kind: "unexpected" };
  }
}

function denied() {
  return Object.assign(new Error("staff_access_denied"), { code: "42501" });
}

// Get the subject from Auth, never the request body. All queries use the same
// checked-out connection and COMMIT/ROLLBACK clears the transaction-local claim.
export async function asStaff<T>(token: string, operation: (db: QueryExecutor) => Promise<T>) {
  if (!token) throw denied();
  const auth = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  const { data, error } = await auth.auth.getUser(token);
  if (error && (isAuthRetryableFetchError(error) || error.status === 429 || (error.status ?? 0) >= 500)) {
    throw Object.assign(new Error("Auth unavailable"), { code: "auth_unavailable" });
  }
  if (error || !data.user || data.user.is_anonymous) throw denied();
  const claims = JSON.stringify({ sub: data.user.id });
  return withTransaction(async (db) => {
    await db.query("select set_config('request.jwt.claims',$1,true)", [claims]);
    await db.query("select crm_private.require_active(public.crm_current_staff_id())");
    return operation(db);
  });
}

export async function createEvent(token: string, input: unknown): Promise<SaveResult> {
  const event = parseEvent(input);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.create_event($1) as saved", [JSON.stringify(event)]);
    const saved: SaveResult = result.rows[0].saved;
    await saveIntakeProgress(db, saved, event.progress_note);
    return saved;
  });
}

export async function editNotes(
  token: string,
  eventId: string,
  revision: number,
  notes: string | null,
): Promise<number> {
  const edit = parseNotes(eventId, revision, notes);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.edit_notes($1,$2,$3) as revision", [
      edit.eventId,
      edit.revision,
      edit.notes,
    ]);
    return result.rows[0].revision;
  });
}

export async function completeFollowUp(
  token: string,
  eventId: string,
  workId: string,
  next?: unknown,
): Promise<{ next_id: string | null; revision: number }> {
  const command = parseCompletion(eventId, workId, next);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.complete_follow_up($1,$2,$3) as next_id", [
      command.eventId,
      command.workId,
      command.next,
    ]);
    // Read before releasing the event lock so this revision belongs to our change.
    const event = await db.query("select revision from public.crm_events where id=$1", [command.eventId]);
    return { next_id: result.rows[0].next_id, revision: event.rows[0].revision };
  });
}

// Call before committing the intake transaction. The original request hash
// covers the note as well, including retries after a lost response.
export async function saveIntakeProgress(db: QueryExecutor, saved: SaveResult, body?: string | null) {
  if (!body || saved.replayed) return;
  await db.query("select crm_private.append_progress($1,null,$2)", [saved.event_id, body]);
}

export async function postProgress(token: string, input: unknown): Promise<{ id: string; replayed: boolean }> {
  const { event_id, request_id, body } = parseProgress(input);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.append_progress($1,$2,$3) as saved", [
      event_id, request_id, body,
    ]);
    return result.rows[0].saved;
  });
}
