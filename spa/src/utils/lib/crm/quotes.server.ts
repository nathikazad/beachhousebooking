import { number, object, string, ValidationError } from "yup";
import type { QueryExecutor } from "../helper";
import { CrmInputError } from "./contracts";
import { asStaff } from "./events.server";
import type { Gst } from "./quotes";
import type { CrmRows } from "./database.types";

const id = string().uuid().lowercase();
const command = object({
  eventId: id.required(),
  revision: number().integer().positive().max(2147483646).required(),
  request_id: id.required(),
  previous_version_id: id.nullable().defined(),
  title: string().trim().required(),
  notes: string().trim().nullable().defined(),
  amount_paise: number().integer().min(0).max(Number.MAX_SAFE_INTEGER).required(),
}).noUnknown().required();

export function parseQuoteEdit(input: unknown) {
  try {
    return command.validateSync(input, { strict: true });
  } catch (error) {
    if (error instanceof ValidationError) throw new CrmInputError(error.path || "quote");
    throw error;
  }
}

// Both recording a share and correcting a price must target the exact
// reviewed version. The caller holds the parent event lock.
type Offer = Pick<CrmRows["crm_quote_versions"], "id" | "title" | "amount_paise" | "inclusions" | "deposit_paise"> & {
  gst: Gst | null;
};
export async function readCurrentOffer(
  db: QueryExecutor, eventId: string, versionId: string,
): Promise<Offer | null> {
  const { rows } = await db.query(
    `select q.id, q.title, q.amount_paise, q.gst, q.inclusions, q.deposit_paise
     from public.crm_events e join public.crm_quote_versions q on q.event_id=e.id
     where e.id=$1 and q.id=$2 and (q.title is not null or q.id=e.current_quote_version_id)
       and not exists (select from public.crm_quote_versions where previous_version_id=q.id)
       and crm_private.require_active(public.crm_current_staff_id()) is not null`,
    [eventId, versionId],
  );
  return rows[0] ? { ...rows[0], amount_paise: Number(rows[0].amount_paise),
    deposit_paise: rows[0].deposit_paise == null ? null : Number(rows[0].deposit_paise) } : null;
}

function stale(): never {
  throw Object.assign(new Error("Review the event again"), { code: "CR003" });
}

export function saveQuote(token: string, input: unknown) {
  const { eventId, revision, request_id, previous_version_id, title, amount_paise, notes } = parseQuoteEdit(input);
  return asStaff(token, async (db) => {
    const [event] = (await db.query(
      `select revision, public.crm_current_staff_id() as actor
       from public.crm_events where id=$1 for no key update`, [eventId],
    )).rows;
    if (!event) stale();

    // The immutable version is also the receipt. Check it before rejecting
    // a stale revision so a lost response survives a later correction.
    const [receipt] = (await db.query(
      `select id, event_id, event_revision, previous_version_id, title, amount_paise, notes
       from public.crm_quote_versions where actor_staff_id=$1 and request_id=$2`,
      [event.actor, request_id],
    )).rows;
    if (receipt) {
      if (receipt.event_id !== eventId || receipt.event_revision !== revision + 1 ||
          receipt.previous_version_id !== previous_version_id || receipt.title !== title ||
          Number(receipt.amount_paise) !== amount_paise || receipt.notes !== notes)
        throw Object.assign(new Error("Changed quote retry"), { code: "CR002" });
      return { revision: receipt.event_revision, versionId: receipt.id, replayed: true };
    }
    if (event.revision !== revision) stale();
    const prior = previous_version_id ? await readCurrentOffer(db, eventId, previous_version_id) : null;
    if (previous_version_id && !prior) stale();

    const [version] = (await db.query(
      `insert into public.crm_quote_versions
        (event_id, actor_staff_id, request_id, event_revision, previous_version_id, title, amount_paise,
         notes, gst, inclusions, deposit_paise)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [eventId, event.actor, request_id, revision + 1, previous_version_id, title, amount_paise,
        notes, prior?.gst, prior?.inclusions, prior?.deposit_paise],
    )).rows;
    await db.query(
      `update public.crm_events set revision=revision+1, updated_by=$2, updated_at=clock_timestamp()
       where id=$1`, [eventId, event.actor],
    );
    await db.query(
      `insert into public.crm_event_history(event_id, actor_staff_id, kind, details)
       values($1,$2,'quote_edited',$3)`,
      [eventId, event.actor, JSON.stringify({
        revision: revision + 1, version_id: version.id, previous_version_id, title, amount_paise,
      })],
    );
    return { revision: revision + 1, versionId: version.id, replayed: false };
  });
}
