import type { SupabaseClient } from "@supabase/supabase-js";

export type PhotoSession = {
  client: SupabaseClient;
  staff: { auth_user_id: string };
  recheck: () => void;
};

export class ImageRejected extends Error {}
export class DraftRejected extends Error {}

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
    signal: AbortSignal.timeout(method === "PUT" ? 120_000 : 30_000),
  });
  if (result.status === 401 || result.status === 403) recheck();
  if (!result.ok) {
    if (method === "PUT" && result.status === 413) {
      throw new ImageRejected("This photo is too large. Choose one up to 4 MB.");
    }
    if (method === "PUT" && result.status === 400) {
      const failure = await result.json();
      if (failure?.kind === "invalid" && failure.path === "image") {
        throw new ImageRejected("This photo couldn’t be read.");
      }
      if (failure?.kind === "invalid" && failure.path === "photos.draft") {
        throw new DraftRejected("This draft is no longer available. Retry to upload your photos again.");
      }
    }
    throw Error();
  }
  return result;
}
