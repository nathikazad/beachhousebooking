import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError } from "../../../utils/lib/crm/events.server";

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
    const status = {
      invalid: 400,
      denied: 403,
      changed_retry: 409,
      stale: 409,
      needs_follow_up: 409,
      retry: 503,
      unexpected: 500,
    }[failure.kind];
    return res.status(status).json(failure);
  }
}
