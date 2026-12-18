import { boolean, mixed, number, object, string } from "yup";
import { CrmInputError, OPEN_STAGES } from "./contracts";
import { asStaff } from "./events.server";

const id = string().uuid().required();
const command = object({
  event_id: id,
  revision: number().integer().positive().max(2147483647).required(),
  stage: mixed<(typeof OPEN_STAGES)[number]>().oneOf(OPEN_STAGES).required(),
  request_id: id,
  assign_to_me: boolean().optional(),
}).noUnknown().required();

export function changeOpenStage(token: string, input: unknown) {
  if (!command.isValidSync(input, { strict: true })) throw new CrmInputError("stage");
  const { event_id, revision, stage, request_id } = input;
  return asStaff(token, async (db) => {
    const { rows } = await db.query("select * from crm_private.set_open_stage($1,$2,$3,$4,$5)", [
      event_id, revision, stage, request_id, input.assign_to_me ?? false,
    ]);
    return rows[0];
  });
}
