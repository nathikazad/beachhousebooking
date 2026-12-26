import { expect, it } from "vitest";
import { CrmInputError, parseQuoteSent } from "./contracts";

const preview = { mode: "preview", versionId: crypto.randomUUID(), eventId: crypto.randomUUID(), revision: 1 };
const confirm = { ...preview, mode: "confirm", request_id: crypto.randomUUID(), fingerprint: "0".repeat(64) };

it("accepts only the preview target or the confirmation identity", () => {
  expect(parseQuoteSent(preview)).toEqual(preview);
  expect(parseQuoteSent({ ...preview, retry_id: confirm.request_id })).toMatchObject({
    retry_id: confirm.request_id,
  });
  expect(parseQuoteSent(confirm)).toEqual(confirm);
});
it.each([
  null,
  { ...preview, mode: "send" },
  { ...preview, versionId: undefined },
  { ...confirm, versionId: "wrong" },
  { ...preview, revision: "1" },
  { ...preview, eventId: "x" },
  { ...preview, retry_id: "bad" },
  { ...confirm, retry_id: confirm.request_id },
  { ...preview, request_id: confirm.request_id },
  { ...confirm, revision: 1.5 },
  { ...confirm, revision: 0 },
  { ...confirm, stage: "converted" },
  { ...confirm, actor_staff_id: crypto.randomUUID() },
  { ...confirm, amount_paise: 100 },
  { ...confirm, snapshot: {} },
  { ...confirm, request_id: "" },
  { ...confirm, fingerprint: "x".repeat(64) },
  { ...confirm, fingerprint: undefined },
])("rejects malformed or client-supplied quote data %#", (input) => {
  expect(() => parseQuoteSent(input)).toThrow(CrmInputError);
});
