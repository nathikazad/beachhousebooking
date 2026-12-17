import type { NextApiRequest, NextApiResponse } from "next";
import { classifyCrmError, crmErrorStatus } from "../../../utils/lib/crm/events.server";
import { readForm } from "../../../utils/lib/crm/scan.server";
import { VisionFailure } from "../../../utils/lib/crm/vision.server";

export const config = { api: { bodyParser: { sizeLimit: "1kb" } }, maxDuration: 60 };

export default async function scan(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  if (res.destroyed) return;
  const client = new AbortController();
  const onClose = () => {
    if (!res.writableFinished) client.abort();
  };
  res.once("close", onClose);
  try {
    const draft = await readForm(token, req.body, undefined, client.signal);
    if (client.signal.aborted) return;
    return res.status(200).json(draft);
  } catch (error) {
    if (client.signal.aborted) return;
    if (error instanceof VisionFailure) {
      const statuses = { unsupported: 415, invalid: 422, timeout: 504, unavailable: 503 };
      return res.status(statuses[error.kind]).json({ kind: error.kind });
    }
    const { kind } = classifyCrmError(error);
    return res.status(crmErrorStatus[kind]).json({ kind });
  } finally {
    res.off("close", onClose);
  }
}
