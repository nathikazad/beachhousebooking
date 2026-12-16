import { parseScanResponse, type ScanSelection } from "../../../utils/lib/crm/scan";
import { DraftRejected, type PhotoSession } from "./requests";

export class ScanError extends Error {}

export async function requestScan(
  { client, staff, recheck }: PhotoSession,
  selected: ScanSelection,
  signal: AbortSignal,
) {
  const {
    data: { session },
    error,
  } = await client.auth.getSession();
  signal.throwIfAborted();
  if (!session || error || session.user.id !== staff.auth_user_id) {
    recheck();
    throw new ScanError("Check your staff access.");
  }
  const response = await fetch("/api/crm/scan", {
    method: "POST",
    signal,
    cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
    body: JSON.stringify(selected),
  });
  signal.throwIfAborted();
  if (response.status === 401 || response.status === 403) {
    recheck();
    throw new ScanError("Check your staff access.");
  }
  if (response.status === 504) throw new ScanError("Reading took too long.");
  if (response.status === 415) throw new ScanError("The reader doesn’t support these photos.");
  if (response.status === 422)
    throw new ScanError("Couldn’t read the form. Check the lighting and page edges.");
  if (response.status === 400 && (await response.json())?.kind === "invalid")
    throw new DraftRejected("These uploads are out of date.");
  if (!response.ok) throw new ScanError("The form reader is unavailable.");
  return parseScanResponse(await response.json(), selected);
}
