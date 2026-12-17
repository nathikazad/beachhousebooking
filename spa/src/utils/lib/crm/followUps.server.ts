import { parseFollowUpChange, parseLegacyReceipt } from "./contracts";
import { asStaff } from "./events.server";

export function changeFollowUp(token: string, input: unknown): Promise<{ revision: number }> {
  // SQL checks the fingerprint first and rejects fresh legacy commands.
  const command =
    input &&
    typeof input === "object" &&
    "item" in input &&
    input.item &&
    typeof input.item === "object" &&
    "recipient_contact_id" in input.item
      ? parseLegacyReceipt(input)
      : parseFollowUpChange(input);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.change_follow_up($1) as revision", [
      JSON.stringify(command),
    ]);
    return result.rows[0];
  });
}
