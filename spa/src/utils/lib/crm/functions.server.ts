import { parseFunctionChange } from "./contracts";
import { asStaff } from "./events.server";

export async function changeFunction(token: string, input: unknown): Promise<number> {
  const change = parseFunctionChange(input);
  return asStaff(token, async (db) => {
    const result = await db.query(
      "select crm_private.change_function_with_choices($1,$2,$3,$4,$5) as revision",
      [
        change.eventId,
        change.revision,
        change.action,
        "functionId" in change ? change.functionId : null,
        "value" in change ? change.value : null,
      ],
    );
    return result.rows[0].revision;
  });
}
