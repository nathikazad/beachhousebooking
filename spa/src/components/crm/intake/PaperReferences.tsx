import React from "react";
import { fields, type ScanDraftV2, type Reading } from "../../../utils/lib/crm/scan";
import { ReviewSection, ReviewRow } from "../ui";

// These fragments have no one-to-one editable value. In particular a name
// on paper is neither an approved assignee nor a confirmed person.
export function PaperReferences({ reading }: { reading: ScanDraftV2 }) {
  const { prices, quote, next_steps, progress } = reading;
  if (!prices.length && !Object.keys(quote).length && !next_steps.length && !progress.length) return null;
  function rows(title: string, labels: Record<string, string>, items: Record<string, Reading | undefined>[]) {
    return items.map((item, index) => (
      <ReviewRow
        key={title + index}
        label={items.length === 1 ? title : title + " " + (index + 1)}
        value={Object.entries(item).map(
          ([key, cell]) =>
            cell && (
              <p key={key}>
                {labels[key]} · {cell.raw}
                {cell.uncertain && " · Unclear"}
              </p>
            ),
        )}
      />
    ));
  }
  return (
    <ReviewSection title="On the paper form">
      <p>For comparison only. Review written actions here. You can add a reminder after saving.</p>
      {rows("Written price", fields.prices, prices)}
      {Object.keys(quote).length > 0 && rows("Quote details", fields.quote, [quote])}
      {rows("Action", fields.next_steps, next_steps)}
      {rows("Update", fields.progress, progress)}
    </ReviewSection>
  );
}
