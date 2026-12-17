import React from "react";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import { gstLabel, type Quote } from "../../../utils/lib/crm/quotes";
import type { QuoteVersion } from "../../../utils/lib/crm/quoteHistory";
import { ReviewRow, TextAction } from "../ui";
import styles from "./quotes.module.css";

const date = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "short",
});
function amount(item: Quote) {
  return formatRupees(item.amount_paise) + " · " + gstLabel(item.gst);
}
function Terms({ item }: { item: Quote }) {
  return (
    <>
      {item.inclusions && <ReviewRow label="Includes" value={item.inclusions} />}
      {item.extras.length > 0 && (
        <ReviewRow
          label="Optional"
          value={item.extras
            .map(
              (extra) =>
                extra.name +
                " · " +
                (extra.price_paise === null ? "Price unknown" : formatRupees(extra.price_paise)),
            )
            .join(", ")}
        />
      )}
      {(item.deposit_paise !== null || item.deposit_terms) && (
        <ReviewRow
          label="Refundable deposit"
          value={[
            item.deposit_paise === null ? "Amount unknown" : formatRupees(item.deposit_paise),
            item.deposit_terms,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
      )}
      {item.other_terms && <ReviewRow label="Other terms" value={item.other_terms} />}
      {item.revision_note && <ReviewRow label="Staff note" value={item.revision_note} />}
    </>
  );
}

export function QuoteSummary({
  quote,
  history = [],
  needsReview,
  onEdit,
}: {
  quote?: Quote;
  history?: QuoteVersion[];
  needsReview?: boolean;
  onEdit?: (button: HTMLButtonElement) => void;
}) {
  // An imported estimate's timestamp records the upgrade, not when it was quoted.
  const offers = [...history].sort((a, b) => Number(a.imported_estimate) - Number(b.imported_estimate));
  return (
    <>
      {needsReview ? (
        <p role="status">
          Check the quote history and confirm the event price before recording a sent quote.
        </p>
      ) : (
        <ReviewRow
          label="Quoted amount"
          value={
            !quote ? (
              "Not quoted yet"
            ) : onEdit ? (
              <TextAction onClick={(e) => onEdit(e.currentTarget)}>{amount(quote)}</TextAction>
            ) : (
              amount(quote)
            )
          }
        />
      )}
      {quote && <Terms item={quote} />}
      {history.length > 0 && (
        <details className={styles.history}>
          <summary>Quote history ({history.length})</summary>
          <p>Some offers may never have been current. Check Progress updates for the terms recorded as sent.</p>
          {offers.map((version) => (
            <article key={version.id}>
              <strong>{amount(version)}</strong>
              <p>
                {version.imported_estimate
                  ? "Imported estimate · Original date unknown"
                  : [version.actor?.display_name, date.format(new Date(version.created_at)) + " IST"]
                      .filter(Boolean)
                      .join(" · ")}
              </p>
              <Terms item={version} />
            </article>
          ))}
        </details>
      )}
    </>
  );
}
