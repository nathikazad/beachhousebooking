import type { QueryExecutor } from "../helper";
import { CrmInputError } from "./contracts";
import { asStaff } from "./events.server";
import { lockDraft, readOriginal } from "./photos.server";
import { parseReading, parseSelection } from "./scan";
import { readImages, scanAvailable, VisionFailure } from "./vision.server";

export async function readForm(
  token: string,
  input: unknown,
  reader?: typeof readImages,
  client?: AbortSignal,
) {
  client?.throwIfAborted();
  const photos = parseSelection(input);
  async function selected(db: QueryExecutor, thumbnail = false) {
    // Attachment grants broader read access. Only the creator of a live,
    // unattached draft may start or receive a reading.
    client?.throwIfAborted();
    await lockDraft(db, photos.draft_id);
    client?.throwIfAborted();
    const front = await readOriginal(db, photos.draft_id, "front", thumbnail);
    client?.throwIfAborted();
    const back = await readOriginal(db, photos.draft_id, "back", thumbnail);
    if (front.version !== photos.front || back.version !== photos.back)
      throw new CrmInputError("photos.draft");
    return { front, back };
  }

  // Check staff, ownership and versions even when scanning is disabled.
  const enabled = !!reader || scanAvailable();
  const { front, back } = await asStaff(token, (db) => selected(db, !enabled));
  client?.throwIfAborted();
  if (!enabled) throw new VisionFailure("unavailable");
  const timeout = new AbortController();
  const signal = client ? AbortSignal.any([client, timeout.signal]) : timeout.signal;
  const timer = setTimeout(() => timeout.abort(), 45_000);
  let output: unknown;
  try {
    output = await (reader ?? readImages)(front.bytes, back.bytes, signal);
    signal.throwIfAborted();
  } catch (error) {
    client?.throwIfAborted();
    if (timeout.signal.aborted) throw new VisionFailure("timeout");
    throw error instanceof VisionFailure ? error : new VisionFailure("unavailable");
  } finally {
    clearTimeout(timer);
  }
  let reading;
  try {
    reading = parseReading(output, photos);
  } catch {
    throw new VisionFailure("invalid");
  }
  // Inference never holds a connection or lock. Check identity, membership,
  // discard, expiry, attachment and retakes again before disclosing text.
  await asStaff(token, (db) => selected(db, true));
  client?.throwIfAborted();
  return reading;
}
