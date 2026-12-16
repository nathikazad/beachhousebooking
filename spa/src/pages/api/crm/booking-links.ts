import type { NextApiRequest, NextApiResponse } from "next";
import { BookingError, bookingLinks } from "../../../utils/lib/crm/bookingLinks.server";
import { classifyCrmError, crmErrorStatus } from "../../../utils/lib/crm/events.server";

export default async function handle(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    return res.status(200).json(await bookingLinks(token, req.body));
  } catch (error) {
    if (error instanceof BookingError)
      return res.status(error.kind === "denied" ? 403 : error.kind === "invalid" ? 400 : 409).json({ kind: error.kind });
    const { kind } = classifyCrmError(error);
    return res.status(crmErrorStatus[kind]).json({ kind });
  }
}
