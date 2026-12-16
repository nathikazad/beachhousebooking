import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError, editNotes } from "../../../utils/lib/crm/events.server";

export default async function notes(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  const { id, revision, notes } = req.body ?? {};
  try {
    const saved = await editNotes(token, id, revision, notes);
    return res.status(200).json({ revision: saved });
  } catch (error) {
    const { kind } = classifyCrmError(error);
    const status = {
      invalid: 400,
      denied: 403,
      stale: 409,
      retry: 503,
      unexpected: 500,
      changed_retry: 409,
      needs_follow_up: 409,
    };
    return res.status(status[kind]).json({ kind });
  }
}
