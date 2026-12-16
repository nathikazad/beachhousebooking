import React, { useState } from "react";
import { FiChevronRight, FiFileText } from "react-icons/fi";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import {
  gstLabel,
  plainOption,
  putOption,
  type QuoteBook,
  type QuoteOption,
} from "../../../utils/lib/crm/quotes";
import { TextAction } from "../ui";
import { QuoteOptionForm } from "./QuoteOptionForm";
import styles from "./quotes.module.css";

type Props = {
  book?: QuoteBook;
  estimate: number | null;
  onChange: (book: QuoteBook) => void;
  disabled?: boolean;
};

export function QuoteOptions({ book, estimate, onChange, disabled }: Props) {
  const [editing, setEditing] = useState<{ base?: QuoteBook; item?: QuoteOption; number: number }>();
  function open(item?: QuoteOption) {
    const base =
      book ??
      (estimate === null ? undefined : putOption(undefined, plainOption(estimate, "Original estimate")));
    setEditing({
      base,
      item,
      number: item && base ? base.options.indexOf(item) + 1 : (base?.options.length ?? 0) + 1,
    });
  }
  function close() {
    setEditing(undefined);
  }
  return (
    <div>
      <div className={styles.bar}>
        <h3>Quote options</h3>
        <TextAction disabled={disabled} onClick={() => open()}>
          + Add option
        </TextAction>
      </div>
      {!book && estimate !== null && (
        <TextAction
          disabled={disabled}
          onClick={() => {
            const item = plainOption(estimate, "Original estimate");
            setEditing({ item, number: 1 });
          }}
        >
          {formatRupees(estimate)} · Quote details
        </TextAction>
      )}
      {book?.options.map((item) => (
        <div key={item.option_id} className={styles.option}>
          <button type="button" className={styles.open} disabled={disabled} onClick={() => open(item)}>
            <FiFileText aria-hidden />
            <span>
              <strong>
                {item.name} · {formatRupees(item.amount_paise)}
              </strong>
              <small>{[item.inclusions, gstLabel(item.gst)].filter(Boolean).join(" · ")}</small>
            </span>
            <FiChevronRight aria-hidden />
          </button>
          {item.option_id === book.current_option_id ? (
            <span className={styles.current} role="status">
              Current offer
            </span>
          ) : (
            <TextAction
              disabled={disabled}
              aria-label={"Make " + item.name + " current"}
              onClick={(event) => {
                // The selection action disappears. Keep keyboard focus on this package.
                event.currentTarget.parentElement?.querySelector("button")?.focus({ preventScroll: true });
                onChange({ ...book, current_option_id: item.option_id });
              }}
            >
              Make current
            </TextAction>
          )}
        </div>
      ))}
      {editing && (
        <QuoteOptionForm
          option={editing.item}
          number={editing.number}
          onCancel={close}
          onDone={(item) => {
            onChange(putOption(editing.base, item));
            close();
          }}
        />
      )}
    </div>
  );
}
