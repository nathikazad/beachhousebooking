import { asStaff } from "./events.server";
import { parseAppointment, type AppointmentResult } from "./appointments";

export async function changeAppointment(token: string, input: unknown): Promise<AppointmentResult> {
  const command = parseAppointment(input);
  return asStaff(token, async (db) => {
    const result = await db.query("select crm_private.change_appointment($1) as saved", [
      JSON.stringify(command),
    ]);
    return result.rows[0].saved;
  });
}
