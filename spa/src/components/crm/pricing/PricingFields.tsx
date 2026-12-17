import React, { type ReactNode } from "react";
import { QuoteField } from "../quotes/QuoteField";
import { QuoteSummary } from "../quotes/QuoteSummary";
import type { Quote } from "../../../utils/lib/crm/quotes";
import { formatRupees, budgetError, type Pricing, type PricingDraft } from "../../../utils/lib/crm/pricing";
import { FormHint, ReviewRow, ReviewSection, TextAreaField, TextField } from "../ui";

type Props = {
  value: PricingDraft;
  savedQuote?: Quote;
  suggestion?: Quote;
  onChange: (value: PricingDraft) => void;
  disabled?: boolean;
  showNotes?: boolean;
  openQuote?: boolean;
  guardTap: (event: React.MouseEvent) => void;
};

export function PricingFields({
  value,
  savedQuote,
  suggestion,
  openQuote,
  guardTap,
  onChange,
  disabled,
  showNotes = true,
}: Props) {
  function field(key: Exclude<keyof PricingDraft, "quote">) {
    return {
      value: value[key],
      disabled,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        onChange({ ...value, [key]: e.target.value }),
    };
  }

  return (
    <>
      <FormHint>Enter what you know. Leave the rest blank if you haven’t discussed pricing yet.</FormHint>
      <TextField
        label="Customer budget (₹)"
        placeholder="Not shared"
        inputMode="decimal"
        error={budgetError(value)}
        {...field("budget")}
      />
      <QuoteField
        quote={value.quote}
        saved={savedQuote}
        suggestion={suggestion}
        openInitially={openQuote}
        guardTap={guardTap}
        disabled={disabled}
        onChange={(quote) => onChange({ ...value, quote })}
      />
      <FormHint>One quote covers the whole event. Saving won’t mark it as sent.</FormHint>
      <h3 style={{ fontWeight: 580, fontSize: "var(--crm-field)" }}>What did you promise?</h3>
      <TextField label="Next step" placeholder="e.g. Send a quote tomorrow" {...field("next_promise")} />
      {showNotes && <TextAreaField label="Event notes · Optional" rows={2} {...field("notes")} />}
    </>
  );
}

export function PricingSummary({
  value,
  action,
  title = "Budget and quote",
  onEditQuote,
  showNotes = true,
}: {
  value: Pricing;
  action?: ReactNode;
  onEditQuote?: (button: HTMLButtonElement) => void;
  title?: string;
  showNotes?: boolean;
}) {
  return (
    <ReviewSection title={title} action={action}>
      <ReviewRow
        label="Budget"
        value={value.budget_paise === null ? "Budget unknown" : formatRupees(value.budget_paise)}
      />
      <QuoteSummary
        quote={value.quote}
        history={value.previous_quotes}
        needsReview={value.quote_needs_review}
        onEdit={onEditQuote}
      />
      <ReviewRow label="Next step" value={value.next_promise || "Not agreed yet"} />
      {showNotes && value.notes && (
        <ReviewRow label="Notes" value={<span style={{ whiteSpace: "pre-wrap" }}>{value.notes}</span>} />
      )}
    </ReviewSection>
  );
}
