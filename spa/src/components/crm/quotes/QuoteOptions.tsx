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

// Only intake can discard an option. A saved event can also have no saved quotes.
export type DraftOptionActions = {
  requestRemoval: (id: string, event: React.MouseEvent) => void;
  offerRef: (target: HTMLElement | null) => void;
};

type Props = {
  suggestions?: QuoteSeed[];
  book?: QuoteBook;
  saved?: QuoteBook;
  estimate: number | null;
  onChange: (book: QuoteBook, estimateOptionId?: string) => void;
  draftActions?: DraftOptionActions;
  disabled?: boolean;
};

export function QuoteOptions({
  book,
  saved,
  estimate,
  onChange,
  draftActions,
  disabled,
  suggestions,
}: Props) {
  const [editing, setEditing] = useState<{
    base?: QuoteBook;
    item?: QuoteOption;
    seed?: QuoteSeed;
    number: number;
  }>();
  const focusAfterConversion = useRef<string | undefined>(undefined);
  const previous = saved?.options.find((row) => row.option_id === editing?.item?.option_id);
  const unchanged = previous && editing?.item && sameTerms(previous, editing.item);
  function open(trigger: HTMLButtonElement, item?: QuoteOption, seed?: QuoteSeed) {
    // A tap may leave focus on another field. Modal restores the focused element.
    trigger.focus({ preventScroll: true });
    const base =
      !book && !item && estimate !== null
        ? putOption(undefined, plainOption(estimate, "Original estimate"))
        : book;
    let number = item && base ? base.options.indexOf(item) + 1 : (base?.options.length ?? 0) + 1;
    if (draftActions && base) {
      // Removing a row keeps the surviving names. Skip already used defaults.
      const names = new Set(base.options.filter((option) => option !== item).map((option) => option.name));
      while (names.has("Option " + number)) number++;
    }
    setEditing({ base, item, seed, number });
  }
  function close() {
    setEditing(undefined);
  }
  return (
    <div>
      <div className={styles.bar}>
        <h3>Quote options</h3>
        <TextAction disabled={disabled} onClick={(event) => open(event.currentTarget)}>
          + Add option
        </TextAction>
      </div>
      {suggestions?.map((seed, i) =>
        book?.options.some((item) => item.option_id === seed.option_id) ? null : (
          <div key={seed.option_id}>
            <TextAction disabled={disabled} onClick={(event) => open(event.currentTarget, undefined, seed)}>
              Review paper option {i + 1}
              {seed.name && " · " + seed.name}
            </TextAction>
          </div>
        ),
      )}
      {!book && estimate !== null && (
        <TextAction
          disabled={disabled}
          onClick={(event) => open(event.currentTarget, plainOption(estimate, "Original estimate"))}
        >
          {formatRupees(estimate)} · Quote details
        </TextAction>
      )}
      {book?.options.map((item, index) => (
        <div key={item.option_id} className={styles.option} data-draft={draftActions && ""}>
          <button
            type="button"
            ref={(el) => {
              if (item.option_id === book.current_option_id) draftActions?.offerRef(el);
              if (el && focusAfterConversion.current === item.option_id) {
                focusAfterConversion.current = undefined;
                el.focus({ preventScroll: true });
              }
            }}
            className={styles.open}
            disabled={disabled}
            onClick={(event) => open(event.currentTarget, item)}
          >
            {draftActions ? <span className={styles.number}>{index + 1}</span> : <FiFileText aria-hidden />}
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
              aria-label={
                draftActions && book.options.some((other) => other !== item && other.name === item.name)
                  ? `Make ${item.name} current, row ${index + 1}, ${formatRupees(item.amount_paise)}`
                  : "Make " + item.name + " current"
              }
              onClick={(event) => {
                // The selection action disappears. Keep keyboard focus on this package.
                event.currentTarget.parentElement?.querySelector("button")?.focus({ preventScroll: true });
                onChange({ ...book, current_option_id: item.option_id });
              }}
            >
              Make current
            </TextAction>
          )}
          {draftActions && (
            <TextAction
              danger
              disabled={disabled}
              aria-label={`Remove option, row ${index + 1}, ${item.name}, ${formatRupees(item.amount_paise)}`}
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                draftActions.requestRemoval(item.option_id, event);
              }}
            >
              Remove option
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
            if (editing.seed || (conversion && editing.item)) focusAfterConversion.current = item.option_id;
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
