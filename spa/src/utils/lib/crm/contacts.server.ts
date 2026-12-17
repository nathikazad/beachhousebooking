import { splitLegacyContact } from "./legacyContact.server";
import type { QueryExecutor } from "../helper";
import { asStaff } from "./events.server";
import { contactResult, parseContactChange, type ContactChange, type ContactResult } from "./contacts";

export async function writeContact(db: QueryExecutor, command: ContactChange & { primary_only?: true }) {
  const { rows } = await db.query("select crm_private.change_contact($1) as result", [
    JSON.stringify(command),
  ]);
  return contactResult(rows[0]?.result, command.revision);
}

export async function changeContact(token: string, input: unknown): Promise<ContactResult> {
  if (
    input &&
    typeof input === "object" &&
    "operation" in input &&
    (input.operation === "add" || input.operation === "edit")
  )
    input = splitLegacyContact(input).contact;
  const command = parseContactChange(input);
  return asStaff(token, (db) => writeContact(db, command));
}
