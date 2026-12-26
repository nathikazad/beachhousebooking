import { asStaff, insertFunctionChoices, saveIntakeProgress } from "../src/utils/lib/crm/events.server";
import { parseEvent, type SaveResult } from "../src/utils/lib/crm/contracts";
import { applyInquiryPricing } from "../src/utils/lib/crm/pricing.server";
import type { Gst } from "../src/utils/lib/crm/quotes";
import { attachPhotos } from "../src/utils/lib/crm/photos.server";

// Populate legacy records for contact transfers, reopen, stage closure and receipt
// recovery. Only integration fixtures insert linked work. Real intake uses saveInquiry.
export async function createEvent(token: string, input: unknown): Promise<SaveResult> {
  const event = parseEvent(input);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.create_event($1) as saved", [
      JSON.stringify({ ...event, follow_ups: undefined }),
    ]);
    const saved: SaveResult = result.rows[0].saved;
    await insertFunctionChoices(db, saved, event.functions);
    await applyInquiryPricing(db, event, saved);
    await saveIntakeProgress(db, saved, event.progress_note);
    await attachPhotos(db, event.photos, saved);
    if (!saved.replayed && event.follow_ups?.length) {
      await db.query(
        `select crm_private.add_follow_up($1,c.id,w.item,public.crm_current_staff_id())
         from jsonb_array_elements($2::jsonb) w(item)
         join jsonb_array_elements($3::jsonb) x(person) on x.person->>'key'=w.item->>'recipient_key'
         join public.crm_event_contacts c on c.event_id=$1
         join public.crm_people p on p.id=c.person_id
         where p.id=(x.person->>'existing_person_id')::uuid or
          (p.full_name=x.person->>'full_name' and p.phone_e164=x.person->>'phone'
           and c.is_primary=(x.person->>'is_primary')::boolean)`,
        [saved.event_id, JSON.stringify(event.follow_ups), JSON.stringify(event.contacts)],
      );
    }
    return saved;
  });
}

// Create pre-BH-111 evidence without exposing retired fields to the intake API.
// Only for fixtures that need the historic pointer, terms or revision numbering.
export async function seedLegacyQuote(token: string, eventId: string, quote: Quote) {
  await asStaff(token, (db) =>
    db.query("select crm_private.save_event_pricing($1,null,$2)", [eventId, JSON.stringify({ quote })]),
  );
}

export type Quote = {
  amount_paise: number;
  gst: Gst | null;
  inclusions: string | null;
  deposit_paise: number | null;
  revision_note: string | null;
};

export function plainQuote(amount_paise: number): Quote {
  return { amount_paise, gst: null, inclusions: null, deposit_paise: null, revision_note: null };
}
