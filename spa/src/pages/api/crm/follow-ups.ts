import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError } from "../../../utils/lib/crm/events.server";
import { changeFollowUp } from "../../../utils/lib/crm/followUps.server";

export default async function followUps(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    return res.status(200).json(await changeFollowUp(token, req.body));
  } catch (error) {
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
