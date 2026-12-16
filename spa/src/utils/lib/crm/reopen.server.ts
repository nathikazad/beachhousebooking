import { parseReopen } from "./contracts";
import { asStaff } from "./events.server";

function stale(): never {
  throw Object.assign(new Error("Reload the event"), { code: "CR003" });
}

type Loss = {
  kind: string;
  details: { previous_stage: string; quote_id: string | null; amount_paise: number | null; revision: number };
};
type Sent = {
  id: string;
  details: { revision: number; amount_paise: number; quote_id: string; snapshot: { amount_paise: number } };
};

// No response can close either stage. The working estimate is never evidence of a sent quote.
export function restoredStage(loss: Loss, sent?: Sent) {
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
    sent.details.quote_id === quote_id &&
    Number.isInteger(sent.details.revision) &&
    sent.details.revision < revision &&
    amount_paise !== null &&
    Number.isSafeInteger(amount_paise) &&
    amount_paise >= 0 &&
    amount_paise === sent.details.snapshot?.amount_paise &&
    amount_paise === sent.details.amount_paise
  )
    return previous_stage;
  stale();
}

export function reopenInquiry(token: string, input: unknown) {
  const command = parseReopen(input);
  const { event_id, revision, request_id, loss_id, owner_staff_id, item } = command;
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
      if (!receipt.matches) throw Object.assign(new Error("Changed retry"), { code: "CR002" });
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
    const [sent] = (
      await db.query(
        `select id, details from public.crm_event_history where event_id=$1 and kind='quote_sent'
       order by (details->>'revision')::int desc limit 1`,
        [event_id],
      )
    ).rows;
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
       select $1,$2,'inquiry_reopened',$3::jsonb || jsonb_build_object(
         'fingerprint',encode(sha256(convert_to($4::jsonb::text,'UTF8')),'hex'),
         'work',jsonb_build_object('recipient_name',p.full_name,'due_at',f.due_at,
           'action',f.action,'assignee_staff_id',f.assignee_staff_id))
       from public.crm_follow_ups f
       join public.crm_event_contacts c on c.id=f.recipient_contact_id and c.event_id=f.event_id
       join public.crm_people p on p.id=c.person_id
       where f.event_id=$1 and f.id=$5 returning id`,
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
          work,
        ],
      )
    ).rows;
    if (!entry) stale();
    return { id: entry.id, replayed: false };
  });
}
