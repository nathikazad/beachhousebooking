import type { SupabaseClient } from "@supabase/supabase-js";

export type PhotoSession = {
  client: SupabaseClient;
  staff: { auth_user_id: string };
  recheck: () => void;
};

export class PhotoError extends Error {}

export async function requestPhotos(
  { client, staff, recheck }: PhotoSession,
  params: Record<string, string>,
  method = "GET",
  body?: Blob,
) {
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  if (!session || error || session.user.id !== staff.auth_user_id) {
    recheck();
    throw Error();
  }
  const result = await fetch("/api/crm/photos?" + new URLSearchParams(params), {
    method,
    body,
    cache: "no-store",
    headers: { Authorization: "Bearer " + session.access_token },
    signal: AbortSignal.timeout(30000),
  });
  if (result.status === 401 || result.status === 403) recheck();
  if (!result.ok) {
    if (result.status === 400 && (await result.json()).path === "image") {
      throw new PhotoError("This image couldn’t be read. Choose another photo.");
    }
    throw Error();
  }
  return result;
}
