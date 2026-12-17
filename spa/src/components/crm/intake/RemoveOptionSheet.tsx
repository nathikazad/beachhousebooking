import React, { useId, useState } from "react";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import { currentOption, gstLabel, type QuoteBook, type QuoteOption } from "../../../utils/lib/crm/quotes";
import { BottomSheet, Button } from "../ui";
import s from "./intake.module.css";

function Offer({ option }: { option: QuoteOption }) {
  return (
    <>
      {option.name} · {formatRupees(option.amount_paise)} · {gstLabel(option.gst)}
      {option.inclusions && <small className={s.offerTerms}>{option.inclusions}</small>}
    </>
  );
}

export function RemoveOptionSheet({
  book,
  optionId,
  onCancel,
  onConfirm,
}: {
  book: QuoteBook;
  optionId: string;
  onCancel: () => void;
  onConfirm: (replacementId?: string) => void;
}) {
  const group = useId();
  const [replacement, setReplacement] = useState<string>();
  const index = book.options.findIndex((item) => item.option_id === optionId);
  if (index < 0) return null;
  const current = currentOption(book);
  const last = book.options.length === 1;
  const replacing = !last && optionId === book.current_option_id;
  return (
    <BottomSheet open title={`Remove option ${index + 1}?`} onDismiss={onCancel}>
      <p>
        <strong>
          <Offer option={book.options[index]} />
        </strong>
      </p>
      {last ? (
        <p>This clears the quoted amount and its terms. You can enter a new amount or leave it blank.</p>
      ) : replacing ? (
        <fieldset className={s.replacements}>
          <legend>Choose the new current offer</legend>
          {book.options.map((item, i) =>
            item.option_id === optionId ? null : (
              <label key={item.option_id}>
                <input
                  type="radio"
                  name={group}
                  value={item.option_id}
                  checked={replacement === item.option_id}
                  onChange={() => setReplacement(item.option_id)}
                />
                <span>
                  {i + 1}. <Offer option={item} />
                </span>
              </label>
            ),
          )}
        </fieldset>
      ) : (
        <p>
          Option {book.options.indexOf(current) + 1} stays current.
          <br />
          <Offer option={current} />
        </p>
      )}
      <Button tone="secondary" onClick={onCancel}>
        Cancel
      </Button>
      <Button tone="danger" disabled={replacing && !replacement} onClick={() => onConfirm(replacement)}>
        {replacing ? "Remove and change current offer" : "Confirm removal"}
      </Button>
    </BottomSheet>
  );
}
