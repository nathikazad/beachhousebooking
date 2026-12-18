import { object, string } from "yup";
import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError, crmErrorStatus } from "../../../utils/lib/crm/events.server";
import { reconcileBookings } from "../../../utils/lib/crm/reservationReconcile.server";

export default async function reservationReconcile(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    const payload = object({ eventId: string().uuid().optional() }).noUnknown().required();
    if (!payload.isValidSync(req.body, { strict: true })) return res.status(400).json({ kind: "invalid" });
    await reconcileBookings(token, req.body.eventId);
    res.status(204).end();
  } catch (error) {
    const { kind } = classifyCrmError(error);
    return res.status(crmErrorStatus[kind]).json({ kind });
  }
}
