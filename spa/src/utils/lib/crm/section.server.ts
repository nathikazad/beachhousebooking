import { parseSectionEdit } from "./contracts";
import { asStaff } from "./events.server";

export async function editSection(token: string, input: unknown): Promise<number> {
  const { eventId, revision, ...section } = parseSectionEdit(input);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.edit_event_section($1,$2,$3) as revision", [
      eventId,
      revision,
      JSON.stringify(section),
    ]);
    return result.rows[0].revision;
  });
}
