import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError } from "../../../utils/lib/crm/events.server";
import { changeContact } from "../../../utils/lib/crm/contacts.server";

export default async function contacts(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    return res.status(200).json(await changeContact(token, req.body));
  } catch (error) {
    const { kind } = classifyCrmError(error);
    const status = {
      invalid: 400,
      denied: 403,
      stale: 409,
      changed_retry: 409,
      needs_follow_up: 409,
      retry: 503,
      unexpected: 500,
    }[kind];
    return res.status(status).json({ kind });
  }
}
