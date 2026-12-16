import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError, crmErrorStatus } from "../../../utils/lib/crm/events.server";
import { ChangedInquiry, saveInquiry } from "../../../utils/lib/crm/matching.server";

export default async function events(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    const result = await saveInquiry(token, req.body);
    return res.status(200).json(result);
  } catch (error) {
    if (error instanceof ChangedInquiry) {
      return res.status(409).json({ kind: "changed_retry", event_id: error.eventId });
    }
    const failure = classifyCrmError(error);
    return res.status(crmErrorStatus[failure.kind]).json(failure);
  }
}
