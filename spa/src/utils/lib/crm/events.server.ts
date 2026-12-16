import { createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";
import { attachPhotos } from "./photos.server";
import { QueryExecutor, withTransaction } from "../helper";
import { type CreateEvent, parseEvent, parseNotes, parsePricingEdit, parseProgress, SaveResult } from "./contracts";
import { editQuotePricing } from "./quotes.server";
import { applyInquiryPricing } from "./pricing.server";

type Failure =
  | { kind: "invalid"; path?: string }
  | { kind: "denied" | "changed_retry" | "stale" | "needs_follow_up" | "retry" | "unexpected" };

export const crmErrorStatus: Record<Failure["kind"], number> = {
  invalid: 400,
  denied: 403,
  changed_retry: 409,
  stale: 409,
  needs_follow_up: 409,
  retry: 503,
  unexpected: 500,
};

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
  const transact = await staffTransactions(token);
  return transact(operation);
}

// A photo upload verifies draft access, releases the connection during
// image decoding, then checks active staff again before writing.
export async function staffTransactions(token: string) {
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
  return <T>(operation: (db: QueryExecutor) => Promise<T>) =>
    withTransaction(async (db) => {
      await db.query("select set_config('request.jwt.claims',$1,true)", [claims]);
      try {
        await db.query("select crm_private.require_active(public.crm_current_staff_id())");
      } catch (error) {
        // A revocation can win the row lock after identity lookup. Only this
        // membership check concerns the caller. Preserve assignment errors below.
        if (error && typeof error === "object" && "code" in error && error.code === "CR004") throw denied();
        throw error;
      }
      return operation(db);
    });
}

// Both creation and matched intake append consecutive positions under the event lock.
// Use that insertion order, independent of dates, repeated names and gaps after deletions.
export async function insertFunctionStays(
  db: QueryExecutor,
  saved: SaveResult,
  items: CreateEvent["functions"],
) {
  if (saved.replayed || !items.some((item) => item.stays?.length)) return;
  await db.query(
    `select crm_private.write_function_stays($1, f.id, i.value)
       from jsonb_array_elements($2::jsonb) with ordinality i
       left join public.crm_functions f on f.event_id=$1 and f.position =
         (select max(position) from public.crm_functions where event_id=$1) - $3::integer + i.ordinality
      where jsonb_array_length(i.value) > 0`,
    [saved.event_id, JSON.stringify(items.map((item) => item.stays ?? [])), items.length],
  );
}

// The owning save has already appended its functions and still holds the event lock.
export async function insertFunctionChoices(
  db: QueryExecutor,
  saved: SaveResult,
  items: CreateEvent["functions"],
) {
  if (saved.replayed || !items.some((item) => item.choices)) return;
  await db.query("select crm_private.insert_function_choices($1,$2)", [
    saved.event_id,
    JSON.stringify(items),
  ]);
}

/** Low-level BH-31 command for resolved contacts. Intake routes must use saveInquiry. */
export async function createEvent(token: string, input: unknown): Promise<SaveResult> {
  const event = parseEvent(input);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.create_event($1) as saved", [JSON.stringify(event)]);
    const saved: SaveResult = result.rows[0].saved;
    await insertFunctionChoices(db, saved, event.functions);
    await insertFunctionStays(db, saved, event.functions);
    await applyInquiryPricing(db, event, saved);
    await saveIntakeProgress(db, saved, event.progress_note);
    await attachPhotos(db, event.photos, saved);
    return saved;
  });
}

export async function editPricing(token: string, input: unknown): Promise<number> {
  const edit = parsePricingEdit(input);
  return asStaff(token, async (db) => {
    if (edit.quotes) return editQuotePricing(db, { ...edit, quotes: edit.quotes });
    const result = await db.query("select crm_private.edit_pricing($1,$2,$3,$4,$5) as revision", [
      edit.eventId,
      edit.revision,
      edit.budget_paise,
      edit.estimate_paise,
      edit.next_promise,
    ]);
    return result.rows[0].revision;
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
