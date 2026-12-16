import React from "react";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import { currentOption, gstLabel, type QuoteBook, type QuoteOption } from "../../../utils/lib/crm/quotes";
import type { SavedPackage } from "../../../utils/lib/crm/quoteHistory";
import { ReviewRow } from "../ui";
import styles from "./quotes.module.css";

const date = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "short",
});
function amount(item: QuoteOption) {
  return formatRupees(item.amount_paise) + " · " + gstLabel(item.gst);
}
function Terms({ item }: { item: QuoteOption }) {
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
      {item.revision_note && <ReviewRow label="Staff note" value={item.revision_note} />}
    </>
  );
}

export function QuoteSummary({ book, packages = [] }: { book: QuoteBook; packages?: SavedPackage[] }) {
  const current = currentOption(book);
  const versions = packages.find((item) => item.id === current.option_id)?.versions;
  const revised = versions && versions.length > 1 && amount(versions[0]) !== amount(current);
  return (
    <>
      <ReviewRow label="Current offer" value={current.name} />
      {revised && <ReviewRow label="Base quote" value={amount(versions[0])} />}
      <ReviewRow label={revised ? "Revised price" : "Quote"} value={amount(current)} />
      <Terms item={current} />
      {book.options.map((item) => {
        const history = packages
          .find((row) => row.id === item.option_id)
          ?.versions.slice(0, -1)
          .reverse();
        const alternative = item !== current;
        if (!alternative && !history?.length) return null;
        return (
          <details className={styles.history} key={item.option_id}>
            <summary>
              {alternative ? item.name + " · " + amount(item) : "Previous terms (" + history!.length + ")"}
            </summary>
            {alternative && <Terms item={item} />}
            {history?.map((version) => (
              <article key={version.id}>
                <strong>
                  {version.name} · {amount(version)}
                </strong>
                <p>
                  {version.actor.display_name} · {date.format(new Date(version.created_at))} IST
                </p>
                <Terms item={version} />
              </article>
            ))}
          </details>
        );
      })}
    </>
  );
}
