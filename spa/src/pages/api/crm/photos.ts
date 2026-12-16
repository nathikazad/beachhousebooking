import type { NextApiRequest, NextApiResponse } from "next";
import { CrmInputError } from "../../../utils/lib/crm/contracts";
import { asStaff, classifyCrmError } from "../../../utils/lib/crm/events.server";
import { maxPhotoBytes } from "../../../utils/lib/crm/photos";
import {
  beginPhotos,
  discardPhotos,
  listOriginals,
  putPage,
  readOriginal,
} from "../../../utils/lib/crm/photos.server";

export const config = { api: { bodyParser: false } };

function uuid(value: unknown) {
  if (typeof value !== "string" || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value))
    throw new CrmInputError("id");
  return value;
}

async function readBody(req: NextApiRequest) {
  if (Number(req.headers["content-length"]) > maxPhotoBytes) return null;
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxPhotoBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export default async function photos(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return res.status(401).json({ kind: "denied" });
  try {
    if (req.method === "POST") {
      return res.status(201).json({ draft_id: await asStaff(token, beginPhotos) });
    }
    if (req.method === "GET" && req.query.event) {
      const event = uuid(req.query.event);
      return res.status(200).json(await asStaff(token, (db) => listOriginals(db, event)));
    }
    if (!["GET", "PUT", "DELETE"].includes(req.method ?? "")) {
      res.setHeader("Allow", "POST, PUT, GET, DELETE");
      return res.status(405).end();
    }
    const draft = uuid(req.query.draft);
    if (req.method === "DELETE") {
      await asStaff(token, (db) => discardPhotos(db, draft));
      return res.status(204).end();
    }
    const { side, version, thumb } = req.query;
    if (side !== "front" && side !== "back") throw new CrmInputError("side");
    if (req.method === "PUT") {
      if (typeof version !== "string" || !/^[1-9]\d{0,9}$/.test(version) || Number(version) > 2147483647)
        throw new CrmInputError("version");
      const bytes = await readBody(req);
      if (!bytes) return res.status(413).json({ kind: "invalid", path: "image" });
      await asStaff(token, (db) => putPage(db, draft, side, Number(version), bytes));
      return res.status(204).end();
    }
    const page = await asStaff(token, (db) => readOriginal(db, draft, side, thumb === "1"));
    res.setHeader("Content-Type", page.mime);
    res.status(200).end(page.bytes);
  } catch (error) {
    const failure = classifyCrmError(error);
    const status = failure.kind === "denied" ? 403 : failure.kind === "invalid" ? 400 : 503;
    res.status(status).json(failure);
  }
}
