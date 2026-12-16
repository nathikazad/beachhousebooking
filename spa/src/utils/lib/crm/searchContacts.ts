import type { SupabaseClient } from "@supabase/supabase-js";
import type { SearchContact } from "./eventSearch";
import { getCurrentStaff } from "./reads";

// Read only when searching. Page links directly so no embedded contacts are lost to a row cap.
export async function listSearchContacts(client: SupabaseClient, staffId: string) {
  const contacts: SearchContact[] = [];
  for (;;) {
    let query = client
      .from("crm_event_contacts")
      .select("id,event_id,is_primary,person:crm_people(full_name,phone_e164)")
      .order("id")
      .limit(500);
    if (contacts.length) query = query.gt("id", contacts[contacts.length - 1].id);
    const { data, error } = await query.returns<SearchContact[]>();
    if (error) throw error;
    if (!data.length) break;
    if (data.some((contact) => !contact.person)) throw new Error("Incomplete event contact");
    contacts.push(...data);
  }

  // RLS can silently return an empty page after access changes.
  if ((await getCurrentStaff(client))?.id !== staffId)
    throw Object.assign(new Error("Staff access changed"), { code: "42501" });
  return contacts;
}
