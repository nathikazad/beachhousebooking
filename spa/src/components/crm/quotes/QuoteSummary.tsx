import React from "react";
import { FiEdit2, FiPlus } from "react-icons/fi";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import { gstLabel } from "../../../utils/lib/crm/quotes";
import type { QuoteVersion } from "../../../utils/lib/crm/quoteHistory";
import { ReviewRow, ReviewSection, TextAction } from "../ui";
import s from "./quotes.module.css";

const date = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "short",
});

export function LegacyTerms({ item }: { item: QuoteVersion }) {
  return (
    <>
      {item.gst && <ReviewRow label="Tax" value={gstLabel(item.gst)} />}
      {item.inclusions && <ReviewRow label="Includes" value={item.inclusions} />}
      {Array.isArray(item.extras) && item.extras.map((extra, i) => (
        <ReviewRow key={i} label="Extra" value={extra.name +
          (extra.price_paise == null ? "" : " · " + formatRupees(extra.price_paise))} />
      ))}
      {item.deposit_paise != null && (
        <ReviewRow label="Refundable deposit" value={formatRupees(item.deposit_paise)} />
      )}
      {item.deposit_terms && <ReviewRow label="Deposit terms" value={item.deposit_terms} />}
      {item.other_terms && <ReviewRow label="Other terms" value={item.other_terms} />}
      {item.revision_note && <ReviewRow label="Staff note" value={item.revision_note} />}
    </>
  );
}

export function QuoteLine({ item, editable }: { item: QuoteVersion; editable?: boolean }) {
  return (
    <span className={s.line}>
      <span>{item.title ?? "Earlier quote"}</span>
      <span className={s.amount}>{formatRupees(item.amount_paise)}</span>
      {editable && <FiEdit2 aria-hidden />}
      {item.notes && <span className={s.notes}>{item.notes}</span>}
    </span>
  );
}

export function QuoteSummary({
  quotes,
  history,
  needsReview,
  disabled,
  onEdit,
}: {
  quotes: QuoteVersion[];
  history: QuoteVersion[];
  needsReview: boolean;
  disabled: boolean;
  onEdit: (button: HTMLButtonElement, item?: QuoteVersion) => void;
}) {
  const offers = [...history].sort((a, b) => Number(a.imported_estimate) - Number(b.imported_estimate));
  return (
    <ReviewSection title="Quotes" action={
      <TextAction disabled={disabled} aria-haspopup="dialog" onClick={(e) => onEdit(e.currentTarget)}>
        <FiPlus aria-hidden /> Add quote
      </TextAction>
    }>
      {!quotes.length && !needsReview && <p className={s.empty}>No quotes yet</p>}
      {quotes.map((item) => (
        <React.Fragment key={item.id}>
          <button
            type="button"
            id={"quote-" + item.id}
            className={s.row}
            disabled={disabled}
            aria-haspopup="dialog"
            onClick={(e) => onEdit(e.currentTarget, item)}
          >
            <QuoteLine item={item} editable />
          </button>
          <LegacyTerms item={item} />
        </React.Fragment>
      ))}
      {needsReview && <p role="status">Check quote history for earlier prices with unclear terms.</p>}
      {history.length > 0 && (
        <details className={s.history}>
          <summary>Quote history ({history.length})</summary>
          <p>See Progress updates for the prices recorded as shared.</p>
          {offers.map((item) => (
            <article key={item.id}>
              <QuoteLine item={item} />
              <p>
                {item.imported_estimate
                  ? "Imported estimate · Original date unknown"
                  : [item.actor?.display_name, date.format(new Date(item.created_at)) + " IST"].filter(Boolean).join(" · ")}
              </p>
              <LegacyTerms item={item} />
            </article>
          ))}
        </details>
      )}
    </ReviewSection>
  );
}
