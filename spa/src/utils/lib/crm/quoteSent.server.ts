import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { readSentOffer } from "./sentOffer.server";
import { parseQuoteSent, isOpenStage, type QuoteSentResult } from "./contracts";
import { asStaff } from "./events.server";

function stale(): never {
  throw Object.assign(new Error("Reload the event"), { code: "CR003" });
}

// Preview and confirmation always read through the same pricing owner.
// Only the server-side reader supplies the amount and terms being filed.
export function recordSentQuote(token: string, input: unknown): Promise<QuoteSentResult> {
  const command = parseQuoteSent(input);
  const { eventId, revision } = command;
  return asStaff(token, async (db) => {
    const [event] = (
      await db.query(
        `select id, stage, booking_stage, booking_review, revision, public.crm_current_staff_id() as actor
       from public.crm_events where id=$1 for no key update`,
        [eventId],
      )
    ).rows;
    if (!event) stale();

    // A commit may have outlived the response. A retry can still succeed
    // after later edits or closure, without applying the transition again.
    const requestId = command.mode === "confirm" ? command.request_id : command.retry_id;
    if (requestId) {
      const [receipt] = (
        await db.query(
          `select id, details from public.crm_event_history
         where event_id=$1 and actor_staff_id=$2 and kind='quote_sent'
           and details->>'request_id'=$3`,
          [eventId, event.actor, requestId.toLowerCase()],
        )
      ).rows;
      if (receipt) {
        if (command.versionId && receipt.details.snapshot?.version_id !== command.versionId) stale();
        if (
          command.mode === "confirm" &&
          (receipt.details.revision !== revision + 1 || receipt.details.fingerprint !== command.fingerprint)
        )
          throw Object.assign(new Error("Changed retry"), { code: "CR002" });
        return { kind: "saved", id: receipt.id, replayed: true };
      }
    }

    // The previous release stored only a request ID. That can recover a
    // receipt, never authorize a new preview or infer a replacement offer.
    if (!command.versionId) return { kind: "missing" };
    if (event.booking_stage || event.booking_review || event.revision !== revision || !isOpenStage(event.stage)) stale();
    const offer = await readSentOffer(db, event.id, command.versionId);
    if (!offer) {
      if (command.mode === "confirm") stale();
      return { kind: "missing" };
    }
    const { snapshot, amount, terms } = offer;
    // Derive a separate key for this purpose. Staff can read the entire
    // offer, but only the server can issue a confirmation for that preview.
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error("Missing server signing key");
    const key = createHmac("sha256", secret).update("crm.quote-sent.preview.v1").digest();
    const fingerprint = createHmac("sha256", key)
      .update(JSON.stringify([event.id, event.actor, revision, snapshot]))
      .digest("hex");
    if (command.mode === "preview") return { kind: "preview", amount, terms, fingerprint };
    if (!timingSafeEqual(Buffer.from(command.fingerprint), Buffer.from(fingerprint))) stale();

    const id = randomUUID();
    await db.query(
      `update public.crm_events set stage='quote_sent', revision=revision+1,
       updated_by=$2, updated_at=clock_timestamp() where id=$1`,
      [event.id, event.actor],
    );
    await db.query(
      `insert into public.crm_event_history(id,event_id,actor_staff_id,kind,details)
       values($1,$2,$3,'quote_sent',$4)`,
      [
        id,
        event.id,
        event.actor,
        JSON.stringify({
          quote_id: id,
          previous_stage: event.stage,
          stage: "quote_sent",
          source: "crm",
          revision: revision + 1,
          request_id: command.request_id.toLowerCase(),
          fingerprint,
          amount_paise: snapshot.amount_paise,
          snapshot,
          terms: offer.text,
        }),
      ],
    );
    return { kind: "saved", id, replayed: false };
  });
}
