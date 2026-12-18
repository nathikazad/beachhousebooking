import type { NextApiRequest, NextApiResponse } from "next";

// Old tabs must reload before reopening. A stale owner/reminder command
// must never overwrite the current owner or imply a new follow-up.
export default function reopen(_req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  res.status(409).json({ kind: "stale" });
}
