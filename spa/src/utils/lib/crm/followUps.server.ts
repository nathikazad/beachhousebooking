import { parseFollowUpChange } from "./contracts";
import { asStaff } from "./events.server";

export function changeFollowUp(token: string, input: unknown): Promise<{ revision: number }> {
  const command = parseFollowUpChange(input);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.change_follow_up($1) as revision", [
      JSON.stringify(command),
    ]);
    return result.rows[0];
  });
}
