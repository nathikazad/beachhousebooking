import { parseReopen } from "./contracts";
import { asStaff } from "./events.server";
import {
  isConsistentSentQuote,
  latestSentQuote,
  type SentQuote,
} from "./latestSentQuote.server";

function stale(): never {
  throw Object.assign(new Error("Reload the event"), { code: "CR003" });
}

type Loss = {
  kind: string;
  details: {
    previous_stage: string;
    quote_id: string | null;
    amount_paise: number | null;
    revision: number;
  };
};

// No response can close either stage. The working estimate is never evidence of a sent quote.
export function restoredStage(loss: Loss, sent?: SentQuote) {
  const { previous_stage, quote_id, amount_paise, revision } = loss.details;
  if (
    previous_stage === "new_inquiry" &&
    (loss.kind === "inquiry_declined" || loss.kind === "no_response") &&
    !sent &&
    quote_id === null &&
    amount_paise === null
  )
    return previous_stage;
  if (
    previous_stage === "quote_sent" &&
    (loss.kind === "quote_declined" || loss.kind === "no_response") &&
    sent &&
    sent.id === quote_id &&
    isConsistentSentQuote(sent, revision - 1) &&
    amount_paise === sent.details.amount_paise
  )
    return previous_stage;
  stale();
}

export async function reopenInquiry(token: string, input: unknown) {
  const command = parseReopen(input);
  const { event_id, revision, request_id, loss_id, owner_staff_id, item } =
    command;
  return asStaff(token, async (db) => {
    const [event] = (
      await db.query(
        `select stage, revision, owner_staff_id, public.crm_current_staff_id() as actor
       from public.crm_events where id=$1 for no key update`,
        [event_id],
      )
    ).rows;
    if (!event) stale();

    // Compare the canonical request, even if the event has subsequently closed again.
    const [receipt] = (
      await db.query(
        `select id, details->>'fingerprint'=encode(sha256(convert_to($4::jsonb::text,'UTF8')),'hex') as matches
       from public.crm_event_history where event_id=$1 and actor_staff_id=$2
         and kind='inquiry_reopened' and details->>'request_id'=$3`,
        [event_id, event.actor, request_id, command],
      )
    ).rows;
    if (receipt) {
      if (!receipt.matches)
        throw Object.assign(new Error("Changed retry"), { code: "CR002" });
      return { id: receipt.id, replayed: true };
    }
    if (event.stage !== "lost" || event.revision !== revision) stale();

    // A bare stage update or unrelated cancellation cannot reuse an earlier loss.
    const [loss] = (
      await db.query(
        `select id, kind, details from public.crm_event_history where event_id=$1 and
         (kind='inquiry_reopened' or
          (kind in ('quote_declined','inquiry_declined','no_response') and details->>'stage'='lost'))
       order by (details->>'revision')::int desc limit 1`,
        [event_id],
      )
    ).rows;
    if (
      !loss ||
      loss.id !== loss_id ||
      loss.kind === "inquiry_reopened" ||
      !Number.isInteger(loss.details.revision) ||
      loss.details.revision > revision
    )
      stale();
    const sent = await latestSentQuote(db, event_id);
    const stage = restoredStage(loss, sent);

    await db.query(
      `update public.crm_events set stage=$2, owner_staff_id=crm_private.require_active($3),
       updated_by=$4, updated_at=clock_timestamp(), revision=revision+1 where id=$1`,
      [event_id, stage, owner_staff_id, event.actor],
    );
    const [{ work }] = (
      await db.query("select crm_private.add_follow_up($1,$2,$3,$4) as work", [
        event_id,
        item.recipient_contact_id,
        item,
        event.actor,
      ])
    ).rows;
    const [entry] = (
      await db.query(
        `insert into public.crm_event_history(event_id,actor_staff_id,kind,details)
       values ($1,$2,'inquiry_reopened',$3::jsonb || jsonb_build_object(
         'fingerprint',encode(sha256(convert_to($4::jsonb::text,'UTF8')),'hex')))
       returning id, details ? 'work' as has_work`,
        [
          event_id,
          event.actor,
          {
            request_id,
            loss_id,
            previous_stage: "lost",
            stage,
            revision: revision + 1,
            previous_owner_staff_id: event.owner_staff_id,
            owner_staff_id,
            quote_id: loss.details.quote_id,
            amount_paise: loss.details.amount_paise,
            follow_up_id: work,
            assignee_staff_id: item.assignee_staff_id,
          },
          command,
        ],
      )
    ).rows;
    if (!entry?.has_work) stale();
    return { id: entry.id, replayed: false };
  });
}
