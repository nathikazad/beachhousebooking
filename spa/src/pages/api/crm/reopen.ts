import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError, crmErrorStatus } from "../../../utils/lib/crm/events.server";
import { reopenInquiry } from "../../../utils/lib/crm/reopen.server";

export default async function reopen(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    const result = await reopenInquiry(token, req.body);
    return res.status(200).json(result);
  } catch (error) {
    const { kind } = classifyCrmError(error);
    return res.status(crmErrorStatus[kind]).json({ kind });
  }
}
