import React, { type ReactNode } from "react";
import { formatRupees, budgetError, type Pricing, type PricingDraft } from "../../../utils/lib/crm/pricing";
import { ReviewRow, ReviewSection, TextField } from "../ui";

type Props = {
  value: PricingDraft;
  onChange: (value: PricingDraft) => void;
  disabled?: boolean;
};

export function PricingFields({ value, onChange, disabled }: Props) {
  return (
    <TextField
      label="Customer budget (₹)"
      placeholder="Not shared"
      inputMode="decimal"
      error={budgetError(value)}
      value={value.budget}
      disabled={disabled}
      onChange={(e) => onChange({ budget: e.target.value })}
    />
  );
}

export function PricingSummary({
  value,
  action,
  title = "Customer budget",
}: {
  value: Pricing;
  action?: ReactNode;
  title?: string;
}) {
  return (
    <ReviewSection title={title} action={action}>
      <ReviewRow
        label="Budget"
        value={value.budget_paise === null ? "Not shared" : formatRupees(value.budget_paise)}
      />
    </ReviewSection>
  );
}
