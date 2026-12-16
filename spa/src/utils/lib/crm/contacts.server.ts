import { asStaff } from "./events.server";
import { parseContactChange, type ContactResult } from "./contacts";

export async function changeContact(token: string, input: unknown): Promise<ContactResult> {
  const command = parseContactChange(input);
  return asStaff(token, async (db) => {
    const { rows } = await db.query("select crm_private.change_contact($1) as result", [
      JSON.stringify(command),
    ]);
    return rows[0].result;
  });
}
