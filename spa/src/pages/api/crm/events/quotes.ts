import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError, crmErrorStatus } from "../../../../utils/lib/crm/events.server";
import { saveQuote } from "../../../../utils/lib/crm/quotes.server";

export default async function quotes(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    const result = await saveQuote(token, req.body);
    return res.status(200).json(result);
  } catch (error) {
    const { kind } = classifyCrmError(error);
    return res.status(crmErrorStatus[kind]).json({ kind });
  }
}
