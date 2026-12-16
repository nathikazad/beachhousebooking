import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError } from "../../../utils/lib/crm/events.server";
import { changeFunction } from "../../../utils/lib/crm/functions.server";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    const revision = await changeFunction(token, req.body);
    return res.status(200).json({ revision });
  } catch (error) {
    const failure = classifyCrmError(error);
    const status = {
      invalid: 400,
      denied: 403,
      stale: 409,
      retry: 503,
      unexpected: 500,
      changed_retry: 409,
      needs_follow_up: 409,
    };
    return res.status(status[failure.kind]).json({ kind: failure.kind });
  }
}
