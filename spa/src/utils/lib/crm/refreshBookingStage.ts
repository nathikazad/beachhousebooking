import type { SupabaseClient } from "@supabase/supabase-js";

// A failed check never clears the saved projection. Readers can still show
// the last verified status and explain that Booking needs another check.
export async function syncBookingStages(token: string, eventId?: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch("/api/crm/reconcile", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ eventId }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 401 || response.status === 403)
    throw Object.assign(Error("Staff access changed"), { code: "42501", status: response.status });
  return response.status === 204;
}

export async function refreshBookingStage(client: SupabaseClient, id: string, signal?: AbortSignal) {
  try {
    const { data: { session }, error } = await client.auth.getSession();
    if (error || !session) return false;
    return await syncBookingStages(session.access_token, id, signal);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "42501") throw error;
    signal?.throwIfAborted();
    return false;
  }
}
