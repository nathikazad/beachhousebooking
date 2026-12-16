import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError } from "../../../utils/lib/crm/events.server";
import { checkInquiry } from "../../../utils/lib/crm/matching.server";

export default async function matches(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    return res.status(200).json(await checkInquiry(token, req.body));
  } catch (error) {
    const { kind } = classifyCrmError(error);
    return res.status(kind === "denied" ? 403 : kind === "invalid" ? 400 : 503).json({ kind });
  }
}
