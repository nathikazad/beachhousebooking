import React, { useEffect, useRef, useState } from "react";
import { FiChevronRight, FiFileText } from "react-icons/fi";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import { gstLabel, type Quote } from "../../../utils/lib/crm/quotes";
import { sameTerms } from "../../../utils/lib/crm/quoteHistory";
import { TextAction, TextField } from "../ui";
import { restoreFocus } from "../ui/layout";
import { QuoteDetails } from "./QuoteDetails";
import styles from "./quotes.module.css";

type Props = {
  quote?: Quote;
  saved?: Quote;
  suggestion?: Quote;
  onChange: (quote?: Quote) => void;
  disabled?: boolean;
  openInitially?: boolean;
  guardTap: (event: React.MouseEvent) => void;
};

type Editor = { quote?: Quote; firstInput?: string };

export function QuoteField({ quote, saved, suggestion, onChange, disabled, openInitially, guardTap }: Props) {
  const [editor, setEditor] = useState<Editor | null>(() => (openInitially && quote ? { quote } : null));
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const focusAmount = useRef(!!openInitially && !!quote);
  useEffect(() => {
    // A shortcut has no trigger on the newly mounted budget form. The
    // first save or Clear also replaces the control that opened the editor.
    if (!editor && focusAmount.current) {
      focusAmount.current = false;
      restoreFocus(button.current ?? input.current);
    }
  }, [editor]);

  function open(trigger: HTMLButtonElement, value: Quote) {
    trigger.focus({ preventScroll: true });
    setEditor({ quote: value });
  }

  function commit(next?: Quote) {
    focusAmount.current ||= !!next !== !!quote;
    onChange(next);
    setEditor(null);
  }

  const original = saved && sameTerms(saved, editor?.quote) ? saved : undefined;
  return (
    <>
      {quote ? (
        <button
          ref={button}
          type="button"
          className={styles.open}
          disabled={disabled}
          data-sheet-instruction=""
          onClick={(event) => open(event.currentTarget, quote)}
        >
          <FiFileText aria-hidden />
          <span>
            <small>Quoted amount</small>
            <strong>
              {formatRupees(quote.amount_paise)} · {gstLabel(quote.gst)}
            </strong>
            {quote.inclusions && <small>{quote.inclusions}</small>}
          </span>
          <FiChevronRight aria-hidden />
        </button>
      ) : (
        <>
          <TextField
            ref={input}
            disabled={disabled}
            label="Quoted amount (₹)"
            placeholder="Not quoted yet"
            hint="Entering an amount opens the quote details, including GST and the refundable deposit."
            aria-haspopup="dialog"
            inputMode="decimal"
            value=""
            onChange={(event) => {
              const firstInput = event.target.value;
              if (firstInput) setEditor({ firstInput });
            }}
          />
          {suggestion && (
            <TextAction disabled={disabled} onClick={(event) => open(event.currentTarget, suggestion)}>
              Check {formatRupees(suggestion.amount_paise)} from the paper form
            </TextAction>
          )}
        </>
      )}
      {editor && (
        <div
          style={{ display: "contents" }}
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest("button")) guardTap(event);
          }}
        >
          <QuoteDetails
            firstInput={editor.firstInput}
            previousNote={saved?.revision_note}
            quote={original ? { ...original, revision_note: null } : editor.quote}
            onCancel={() => setEditor(null)}
            onClear={!saved && quote ? () => commit() : undefined}
            onDone={(item) => {
              // Keep an untouched revision's staff note, without carrying it
              // over as the explanation for a different price.
              const unchanged =
                original &&
                !item.revision_note &&
                sameTerms(original, { ...item, revision_note: original.revision_note });
              commit(unchanged ? original : item);
            }}
          />
        </div>
      )}
    </>
  );
}
