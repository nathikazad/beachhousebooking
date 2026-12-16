import sharp from "sharp";
import type { QueryExecutor } from "../helper";
import { CrmInputError, type SaveResult } from "./contracts";
import {
  maxPhotoBytes,
  type PhotoSelection,
  type SavedForm,
  type Side,
} from "./photos";

// All queries run in staff transactions. Scope drafts to the verified creator
// even on server connections which bypass RLS.
export async function beginPhotos(db: QueryExecutor): Promise<string> {
  await db.query(
    "delete from crm_private.intake_forms where event_id is null and expires_at <= now()",
  );
  const result = await db.query(`
    insert into crm_private.intake_forms(staff_id)
    values (crm_private.require_active(public.crm_current_staff_id())) returning id`);
  return result.rows[0].id;
}

export async function lockDraft(db: QueryExecutor, id: string) {
  const result = await db.query(
    `select id from crm_private.intake_forms where id=$1 and staff_id=public.crm_current_staff_id()
     and event_id is null and expires_at > clock_timestamp() for update`,
    [id],
  );
  if (!result.rows.length) throw new CrmInputError("photos.draft");
}

export async function preparePage(bytes: Buffer) {
  if (!bytes.length || bytes.length > maxPhotoBytes)
    throw new CrmInputError("image");
  try {
    // Only decode supported raster formats. Keep the submitted bytes intact.
    const jpeg = bytes[0] === 255 && bytes[1] === 216;
    const png = bytes
      .subarray(0, 8)
      .equals(Buffer.from("89504e470d0a1a0a", "hex"));
    const webp =
      bytes.toString("hex", 0, 4) === "52494646" &&
      bytes.toString("hex", 8, 12) === "57454250";
    if (!jpeg && !png && !webp) throw Error();
    const image = sharp(bytes, {
      limitInputPixels: 50000000,
      failOn: "warning",
    });
    const meta = await image.metadata();
    if (
      (meta.pages ?? 1) > 1 ||
      meta.format !== (jpeg ? "jpeg" : png ? "png" : "webp")
    )
      throw Error();
    const thumbnail = await image
      .rotate()
      .resize(128, 160, { fit: "inside" })
      .jpeg()
      .toBuffer();
    return { bytes, mime: "image/" + meta.format, thumbnail };
  } catch {
    throw new CrmInputError("image");
  }
}

export async function putPage(
  db: QueryExecutor,
  id: string,
  side: Side,
  version: number,
  page: Awaited<ReturnType<typeof preparePage>>,
) {
  const { bytes, mime, thumbnail } = page;
  await lockDraft(db, id);
  const result = await db.query(
    `insert into crm_private.source_photos as p(draft_id,side,version,mime,bytes,thumbnail)
      values ($1,$2,$3,$4,$5,$6)
      on conflict (draft_id,side) do update set version=excluded.version, mime=excluded.mime,
        bytes=excluded.bytes, thumbnail=excluded.thumbnail, uploaded_at=clock_timestamp()
      where p.version < excluded.version or (p.version=excluded.version and p.bytes=excluded.bytes)
      returning version`,
    [id, side, version, mime, bytes, thumbnail],
  );
  if (!result.rows.length) throw new CrmInputError("photos.draft");
}

export async function discardPhotos(db: QueryExecutor, id: string) {
  // A lost acknowledgement can be retried. Never remove an attached form.
  await db.query(
    `delete from crm_private.intake_forms where id=$1 and staff_id=public.crm_current_staff_id()
     and event_id is null`,
    [id],
  );
}

export async function attachPhotos(
  db: QueryExecutor,
  photos: PhotoSelection | undefined,
  saved: SaveResult,
) {
  // The inquiry save owns the parent event lock, revision and replay hash.
  if (!photos || saved.replayed) return;
  await lockDraft(db, photos.draft_id);
  const attached = await db.query(
    `update crm_private.intake_forms set event_id=$2, expires_at=null, attached_at=clock_timestamp()
     where id=$1 and (select jsonb_object_agg(side,version) from crm_private.source_photos where draft_id=$1)
       = $3::jsonb returning staff_id`,
    [
      photos.draft_id,
      saved.event_id,
      JSON.stringify({ front: photos.front, back: photos.back }),
    ],
  );
  if (!attached.rows.length) throw new CrmInputError("photos.draft");
  await db.query(
    `insert into public.crm_event_history(event_id,actor_staff_id,kind)
     values ($1,$2,'photos_attached')`,
    [saved.event_id, attached.rows[0].staff_id],
  );
}

export async function listOriginals(
  db: QueryExecutor,
  eventId: string,
): Promise<SavedForm[]> {
  const result = await db.query(
    `select f.id as draft_id, array_agg(p.side order by p.side desc) as sides
     from crm_private.intake_forms f join crm_private.source_photos p on p.draft_id=f.id
     where f.event_id=$1 and public.crm_current_staff_id() is not null
     group by f.id order by f.attached_at desc, f.id`,
    [eventId],
  );
  return result.rows;
}

export async function readOriginal(
  db: QueryExecutor,
  draftId: string,
  side: Side,
  thumbnail = false,
): Promise<{ bytes: Buffer; mime: string; version: number }> {
  const result = await db.query(
    `select case when $3 then p.thumbnail else p.bytes end as bytes,
            case when $3 then 'image/jpeg' else p.mime end as mime, p.version
     from crm_private.intake_forms f join crm_private.source_photos p on p.draft_id=f.id
     where f.id=$1 and p.side=$2 and public.crm_current_staff_id() is not null
       and (f.event_id is not null or (f.staff_id=public.crm_current_staff_id() and f.expires_at>now()))`,
    [draftId, side, thumbnail],
  );
  if (!result.rows.length) throw new CrmInputError("photos");
  return result.rows[0];
}
