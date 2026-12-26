import { expect, it } from "vitest";
import { eventQuotes, latestQuote, type QuoteVersion } from "./quoteHistory";
import { offerSnapshot } from "./quotes";
import { parseQuoteEdit } from "./quotes.server";
import { CrmInputError } from "./contracts";

const input = {
  eventId: crypto.randomUUID(), revision: 1, request_id: crypto.randomUUID(),
  previous_version_id: null, title: "House only", amount_paise: 0, notes: null,
};

it("requires an explicit price and title and rejects unrelated changes", () => {
  expect(parseQuoteEdit(input)).toEqual(input);
  for (const patch of [
    { title: " " }, { title: null }, { title: " Untrimmed" }, { notes: 123 },
    { amount_paise: "0" }, { amount_paise: -1 }, { amount_paise: null },
    { amount_paise: 0.3 }, { amount_paise: Number.MAX_SAFE_INTEGER + 1 },
    { previous_version_id: "wrong" }, { request_id: "" }, { revision: 0 },
    { actor: "me" }, { stage: "confirmed" }, { budget_paise: 123 }, { gst: "extra" },
  ]) expect(() => parseQuoteEdit({ ...input, ...patch })).toThrow(CrmInputError);
});

function version(id: string, title: string | null, previous_version_id: string | null = null) {
  return { amount_paise: 100, id, title, previous_version_id } as QuoteVersion;
}
it("orders independent offers by first creation even when equal amounts are revised out of order", () => {
  const versions = [
    version("a3", "Villa", "a2"), version("b2", "DJ", "b"), version("a2", "Villa", "a"),
    version("c", "House"), version("b", "DJ"), version("a", "Villa"),
  ];
  const result = eventQuotes(versions, null, null);
  expect(result.quotes.map(v => v.id)).toEqual(["a3", "b2", "c"]);
  expect(result.previous_quotes.map(v => v.id)).toEqual(["a2", "b", "a"]);
  expect(latestQuote(result, "a")?.id).toBe("a3");
  expect(latestQuote(result, "unrelated")).toBeUndefined();
});

it("never promotes unknown historical prices, even when newer than the old pointer", () => {
  const versions = [version("new", null), version("old", null)];
  expect(eventQuotes(versions, null, null).quotes).toEqual([]);
  expect(eventQuotes(versions, "old", 100).quotes).toEqual([versions[1]]);
  expect(eventQuotes([version("edit", "Revised", "old"), ...versions], "old", 100).quotes)
    .toMatchObject([{ id: "edit" }]);
  expect(() => eventQuotes(versions, "missing", 100)).toThrow("Incomplete");
  expect(() => eventQuotes(versions, "old", 0)).toThrow("Incomplete");
});

it("includes the quote title but no staff notes in a shared record", () => {
  const row = { amount_paise: 0, gst: null, inclusions: null, deposit_paise: null, id: "version", title: "DJ", revision_note: "private", notes: "private" };
  const snapshot = offerSnapshot(row);
  expect(snapshot).toEqual({
    version_id: row.id, title: "DJ", amount_paise: 0, gst: null, inclusions: null, deposit_paise: null,
  });
  expect(Object.isFrozen(snapshot)).toBe(true);
});
