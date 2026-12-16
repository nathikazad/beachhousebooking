import { createHash, randomUUID } from "node:crypto";
import type { QueryExecutor } from "../helper";
import { parseQuoteSent } from "./contracts";
import { asStaff } from "./events.server";

export type QuotePreview = {
  amount: string;
  terms: { label: string; value: string }[];
};

type ReadOffer = (
  db: QueryExecutor,
  eventId: string,
) => Promise<(QuotePreview & { snapshot: { amount_paise: number } }) | null>;

function stale(): never {
  throw Object.assign(new Error("Reload the event"), { code: "CR003" });
}

// Preview and confirmation always read through the same pricing owner.
// Only the server-side reader supplies the amount and terms being filed.
export function recordSentQuote(token: string, input: unknown, readOffer: ReadOffer) {
  const command = parseQuoteSent(input);
  const { eventId, revision } = command;
  return asStaff(token, async (db) => {
    const [event] = (
      await db.query(
        `select id, stage, revision, public.crm_current_staff_id() as actor
       from public.crm_events where id=$1 for no key update`,
        [eventId],
      )
    ).rows;
    if (!event) stale();

    // A commit may have outlived the response. A retry can still succeed
    // after later edits or closure, without applying the transition again.
    if (command.mode === "confirm") {
      const [receipt] = (
        await db.query(
          `select id, details from public.crm_event_history
         where event_id=$1 and actor_staff_id=$2 and kind='quote_sent'
           and details->>'request_id'=$3`,
          [eventId, event.actor, command.request_id.toLowerCase()],
        )
      ).rows;
      if (receipt) {
        if (receipt.details.revision !== revision + 1 || receipt.details.fingerprint !== command.fingerprint)
          throw Object.assign(new Error("Changed retry"), { code: "CR002" });
        return { kind: "saved" as const, id: receipt.id, replayed: true };
      }
    }

    if (event.revision !== revision || !["new_inquiry", "quote_sent"].includes(event.stage)) stale();
    const offer = await readOffer(db, event.id);
    if (!offer) {
      if (command.mode === "confirm") stale();
      return { kind: "missing" as const };
    }
    const { snapshot, amount, terms } = offer;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([event.id, event.actor, revision, snapshot]))
      .digest("hex");
    if (command.mode === "preview") return { kind: "preview" as const, amount, terms, fingerprint };
    if (command.fingerprint !== fingerprint) stale();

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
        {
          quote_id: id,
          previous_stage: event.stage,
          stage: "quote_sent",
          revision: revision + 1,
          request_id: command.request_id.toLowerCase(),
          fingerprint,
          amount_paise: snapshot.amount_paise,
          snapshot,
          terms: terms.map(({ label, value }) => label + " · " + value).join("\n"),
        },
      ],
    );
    return { kind: "saved" as const, id, replayed: false };
  });
}
export type QuoteSentResult = Awaited<ReturnType<typeof recordSentQuote>>;
