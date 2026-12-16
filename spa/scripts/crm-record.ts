import type { SupabaseClient } from "@supabase/supabase-js";
import { readHistory } from "../src/utils/lib/crm/progress";
import { getEvent } from "../src/utils/lib/crm/reads";

// Integration assertions need both reads. Staff opening details need only the record.
export async function getEventWithHistory(client: SupabaseClient, id: string) {
  const event = await getEvent(client, id);
  return event && { ...event, history: await readHistory(client, id) };
}
