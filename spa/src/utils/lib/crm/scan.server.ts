import type { QueryExecutor } from "../helper";
import { CrmInputError } from "./contracts";
import { asStaff } from "./events.server";
import { lockDraft, readOriginal } from "./photos.server";
import { parseReading, parseSelection } from "./scan";
import { readImages, VisionFailure } from "./vision.server";

export async function readForm(token: string, input: unknown, reader = readImages) {
  const photos = parseSelection(input);
  async function selected(db: QueryExecutor, thumbnail = false) {
    // Attachment grants broader read access. Only the creator of a live,
    // unattached draft may start or receive a reading.
    await lockDraft(db, photos.draft_id);
    const front = await readOriginal(db, photos.draft_id, "front", thumbnail);
    const back = await readOriginal(db, photos.draft_id, "back", thumbnail);
    if (front.version !== photos.front || back.version !== photos.back)
      throw new CrmInputError("photos.draft");
    return { front, back };
  }

  const { front, back } = await asStaff(token, selected);
  const signal = AbortSignal.timeout(45000);
  let output: unknown;
  try {
    output = await reader(front.bytes, back.bytes, signal);
    signal.throwIfAborted();
  } catch (error) {
    if (signal.aborted) throw new VisionFailure("timeout");
    throw error instanceof VisionFailure ? error : new VisionFailure("unavailable");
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
  return reading;
}
