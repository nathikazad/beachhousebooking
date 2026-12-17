import { QuoteOptions, type DraftOptionActions } from "../quotes/QuoteOptions";
import { QuoteSummary } from "../quotes/QuoteSummary";
import type { QuoteBook, QuoteSeed } from "../../../utils/lib/crm/quotes";
import React, { type ReactNode } from "react";
import {
  effectiveEstimate,
  parseRupees,
  formatRupees,
  pricingErrors,
  type Pricing,
  type PricingDraft,
} from "../../../utils/lib/crm/pricing";
import { FormHint, ReviewRow, ReviewSection, TextAreaField, TextField } from "../ui";

type Props = {
  value: PricingDraft;
  savedQuotes?: QuoteBook;
  suggestions?: QuoteSeed[];
  draftActions?: DraftOptionActions;
  onChange: (value: PricingDraft) => void;
  disabled?: boolean;
  showNotes?: boolean;
};

export function PricingFields({
  value,
  savedQuotes,
  suggestions,
  draftActions,
  onChange,
  disabled,
  showNotes = true,
}: Props) {
  const errors = pricingErrors(value);
  function field(key: Exclude<keyof PricingDraft, "quotes" | "estimateOptionId">) {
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
        error={errors.budget}
        {...field("budget")}
      />
      {!value.quotes && (
        <TextField
          ref={draftActions?.offerRef}
          label="Quoted amount (₹)"
          placeholder="Not quoted yet"
          inputMode="decimal"
          error={errors.estimate}
          {...field("estimate")}
        />
      )}
      <QuoteOptions
        suggestions={suggestions}
        book={value.quotes}
        draftActions={draftActions}
        saved={savedQuotes}
        disabled={disabled || !!errors.estimate}
        estimate={errors.estimate ? null : parseRupees(value.estimate, "estimate_paise")}
        onChange={(quotes, estimateOptionId) =>
          onChange({
            ...value,
            quotes,
            estimateOptionId: estimateOptionId ?? value.estimateOptionId,
          })
        }
      />
      <FormHint>This estimate covers the whole event. It won’t mark a quote as sent.</FormHint>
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
  showNotes = true,
}: {
  value: Pricing;
  action?: ReactNode;
  title?: string;
  showNotes?: boolean;
}) {
  const estimate = effectiveEstimate(value);
  return (
    <ReviewSection title={title} action={action}>
      <ReviewRow
        label="Budget"
        value={value.budget_paise === null ? "Budget unknown" : formatRupees(value.budget_paise)}
      />
      {value.quotes ? (
        <QuoteSummary book={value.quotes} packages={value.packages} />
      ) : (
        <ReviewRow label="Estimate" value={estimate === null ? "Not quoted yet" : formatRupees(estimate)} />
      )}
      <ReviewRow label="Next step" value={value.next_promise || "Not agreed yet"} />
      {showNotes && value.notes && (
        <ReviewRow label="Notes" value={<span style={{ whiteSpace: "pre-wrap" }}>{value.notes}</span>} />
      )}
    </ReviewSection>
  );
}
