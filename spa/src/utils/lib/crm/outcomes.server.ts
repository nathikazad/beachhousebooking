import { asStaff } from "./events.server";
import { isConsistentSentQuote, latestSentQuote } from "./latestSentQuote.server";
import { LOSS_KINDS, parseLoss } from "./outcomes";

function stale(): never {
  throw Object.assign(new Error("Reload the event"), { code: "CR003" });
}

export async function markEventLost(token: string, input: unknown) {
  const command = parseLoss(input);
  const { event_id, revision, request_id, quote_id, decision, reason, note } = command;
  return asStaff(token, async (db) => {
    const [event] = (
      await db.query(
        `select stage, booking_stage, booking_review, revision, owner_staff_id, public.crm_current_staff_id() as actor
       from public.crm_events where id=$1 for no key update`,
        [event_id],
      )
    ).rows;
    if (!event) stale();

    // A retry can arrive after another rep has already reopened the inquiry.
    const [receipt] = (
      await db.query(
        `select id, details from public.crm_event_history
       where event_id=$1 and actor_staff_id=$2 and kind=any($3) and details->>'request_id'=$4`,
        [event_id, event.actor, LOSS_KINDS, request_id],
      )
    ).rows;
    if (receipt) {
      const saved = receipt.details;
      if (
        saved.revision !== revision + 1 ||
        saved.quote_id !== quote_id ||
        saved.decision !== decision ||
        saved.reason !== reason ||
        saved.note !== note
      )
        throw Object.assign(new Error("Changed retry"), { code: "CR002" });
      return { id: receipt.id, replayed: true };
    }

    if (event.booking_stage || event.booking_review || event.revision !== revision) stale();
    let amount: number | null = null;
    let gst = null;
    if (event.stage === "quote_sent") {
      const sent = await latestSentQuote(db, event_id);
      if ((sent?.id ?? null) !== quote_id) stale();
      if (sent) {
        if (!isConsistentSentQuote(sent, revision)) throw Error("Inconsistent sent quote");
        amount = sent.details.amount_paise;
        gst = sent.details.snapshot.gst;
      }
    } else if (event.stage !== "new_inquiry" || quote_id !== null) stale();

    const kind =
      decision === "no_response" ? "no_response" : event.stage === "quote_sent" ? "quote_declined" : "inquiry_declined";
    // Stage triggers retire this event's work inside the same transaction.
    await db.query(
      `update public.crm_events set stage='lost', revision=revision+1,
       updated_by=$2, updated_at=clock_timestamp() where id=$1`,
      [event_id, event.actor],
    );
    const [row] = (
      await db.query(
        `insert into public.crm_event_history(event_id, actor_staff_id, kind, details)
       values ($1,$2,$3,$4) returning id`,
        [
          event_id,
          event.actor,
          kind,
          {
            stage: "lost",
            source: "crm",
            previous_stage: event.stage,
            owner_staff_id: event.owner_staff_id,
            revision: revision + 1,
            request_id,
            decision,
            reason,
            note,
            quote_id,
            amount_paise: amount,
            gst,
          },
        ],
      )
    ).rows;
    return { id: row.id, replayed: false };
  });
}
