import { splitLegacyContact } from "./legacyContact.server";
import { parseSectionEdit } from "./contracts";
import { writeContact } from "./contacts.server";
import { asStaff } from "./events.server";

export async function editSection(token: string, input: unknown): Promise<number> {
  if (input && typeof input === "object" && "section" in input && input.section === "contact")
    input = splitLegacyContact(input).contact;
  const { eventId, revision, ...section } = parseSectionEdit(input);
  return asStaff(token, async (db) => {
    // Older clients can correct only the primary. Check that condition
    // under the same event lock as the correction and its activity record.
    if (section.section === "contact") {
      const result = await writeContact(db, {
        operation: "edit",
        event_id: eventId,
        revision,
        contact_id: section.child_id,
        full_name: section.full_name,
        phone: section.phone,
        relationship: section.relationship,
        make_primary: false,
        primary_only: true,
      });
      if (!("revision" in result)) throw Error("Unexpected contact choice");
      return result.revision;
    }
    const result = await db.query("select crm_private.edit_event_section($1,$2,$3) as revision", [
      eventId,
      revision,
      JSON.stringify(section),
    ]);
    return result.rows[0].revision;
  });
}
