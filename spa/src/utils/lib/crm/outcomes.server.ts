import { asStaff } from "./events.server";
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
        `select stage, revision, owner_staff_id, public.crm_current_staff_id() as actor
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

    if (event.revision !== revision) stale();
    let amount: number | null = null;
    let gst = null;
    if (event.stage === "quote_sent") {
      // Match the offer staff saw. The working estimate may have changed since it was sent.
      const [sent] = (
        await db.query(
          `select id, details from public.crm_event_history
         where event_id=$1 and kind='quote_sent'
         order by (details->>'revision')::int desc limit 1`,
          [event_id],
        )
      ).rows;
      if (!sent || sent.id !== quote_id) stale();
      const offer = sent.details;
      if (
        offer.quote_id !== sent.id ||
        !Number.isInteger(offer.revision) ||
        offer.revision > revision ||
        !Number.isSafeInteger(offer.amount_paise) ||
        offer.amount_paise < 0 ||
        offer.snapshot?.amount_paise !== offer.amount_paise
      )
        throw Error("Inconsistent sent quote");
      amount = offer.amount_paise;
      gst = offer.snapshot.gst;
    } else if (event.stage !== "new_inquiry" || quote_id !== null) stale();

    const kind =
      decision === "no_response" ? "no_response" : quote_id ? "quote_declined" : "inquiry_declined";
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
