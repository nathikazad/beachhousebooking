import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError, crmErrorStatus } from "../../../utils/lib/crm/events.server";
import { changeAppointment } from "../../../utils/lib/crm/appointments.server";

export default async function appointments(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    return res.status(200).json(await changeAppointment(token, req.body));
  } catch (error) {
    const { kind } = classifyCrmError(error);
    return res.status(crmErrorStatus[kind]).json({ kind });
  }
}
