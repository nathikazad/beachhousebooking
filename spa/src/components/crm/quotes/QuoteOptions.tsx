import { sameTerms } from "../../../utils/lib/crm/quoteHistory";
import React, { useRef, useState } from "react";
import { FiChevronRight, FiFileText } from "react-icons/fi";
import { formatRupees } from "../../../utils/lib/crm/pricing";
import {
  gstLabel,
  plainOption,
  putOption,
  type QuoteBook,
  type QuoteOption,
  type QuoteSeed,
} from "../../../utils/lib/crm/quotes";
import { TextAction } from "../ui";
import { QuoteOptionForm } from "./QuoteOptionForm";
import styles from "./quotes.module.css";

type Props = {
  suggestions?: QuoteSeed[];
  book?: QuoteBook;
  saved?: QuoteBook;
  estimate: number | null;
  onChange: (book: QuoteBook, estimateOptionId?: string) => void;
  disabled?: boolean;
};

export function QuoteOptions({ book, saved, estimate, onChange, disabled, suggestions }: Props) {
  const [editing, setEditing] = useState<{
    base?: QuoteBook;
    item?: QuoteOption;
    seed?: QuoteSeed;
    number: number;
  }>();
  const focusAfterConversion = useRef<string | undefined>(undefined);
  const previous = saved?.options.find((row) => row.option_id === editing?.item?.option_id);
  const unchanged = previous && editing?.item && sameTerms(previous, editing.item);
  function open(item?: QuoteOption, seed?: QuoteSeed) {
    const base =
      book ??
      (estimate === null ? undefined : putOption(undefined, plainOption(estimate, "Original estimate")));
    setEditing({
      base,
      item,
      seed,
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
      {suggestions?.map((seed, i) =>
        book?.options.some((item) => item.option_id === seed.option_id) ? null : (
          <div key={seed.option_id}>
            <TextAction disabled={disabled} onClick={() => open(undefined, seed)}>
              Review paper option {i + 1}
              {seed.name && " · " + seed.name}
            </TextAction>
          </div>
        ),
      )}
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
          <button
            type="button"
            ref={(el) => {
              if (el && focusAfterConversion.current === item.option_id) {
                focusAfterConversion.current = undefined;
                el.focus({ preventScroll: true });
              }
            }}
            className={styles.open}
            disabled={disabled}
            onClick={() => open(item)}
          >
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
          option={unchanged ? { ...previous, revision_note: null } : editing.item ?? editing.seed}
          number={editing.number}
          onCancel={close}
          onDone={(item) => {
            // An untouched saved option keeps its existing note. A new revision starts blank.
            const next =
              unchanged &&
              !item.revision_note &&
              sameTerms(previous, {
                ...item,
                revision_note: previous.revision_note,
              })
                ? previous
                : item;
            const conversion = !book && estimate !== null;
            if (conversion && editing.item) focusAfterConversion.current = item.option_id;
            onChange(
              putOption(editing.base, next),
              conversion ? editing.base?.current_option_id ?? item.option_id : undefined,
            );
            close();
          }}
        />
      )}
    </div>
  );
}
