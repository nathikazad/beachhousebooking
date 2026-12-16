import React, { useEffect, useRef, useState } from "react";
import { parseRupees, formatRupees } from "../../../utils/lib/crm/pricing";
import { GST_LABELS, type Gst, type QuoteOption } from "../../../utils/lib/crm/quotes";
import { ModalVisibility } from "../ui/feedback";
import {
  Button,
  FormHint,
  Header,
  MobileLayout,
  SelectField,
  TextAction,
  TextAreaField,
  TextField,
} from "../ui";
import styles from "./quotes.module.css";

const inputAmount = (value: number | null) => (value === null ? "" : formatRupees(value).slice(1));
function amount(value: string) {
  try {
    return parseRupees(value, "estimate_paise");
  } catch {
    return undefined;
  }
}
const invalid = "Enter ₹0 or more with up to two decimal places.";

export function findOpenQuoteDialog() {
  return document.querySelector<HTMLDialogElement>("dialog[data-quote-editor][open]");
}

export function dismissQuoteDialog() {
  const dialog = findOpenQuoteDialog();
  if (!dialog) return false;
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}

type Props = {
  option?: QuoteOption;
  number: number;
  onDone: (item: QuoteOption) => void;
  onCancel: () => void;
};

// Keep the budget and any surrounding edit sheet mounted and inert. Only
// Done can replace this one option in the working draft.
export function QuoteOptionForm({ option, number, onDone, onCancel }: Props) {
  const visible = React.useContext(ModalVisibility);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [name, setName] = useState(option?.name ?? "");
  const [price, setPrice] = useState(inputAmount(option?.amount_paise ?? null));
  const [gst, setGst] = useState(option?.gst ?? "");
  const [included, setIncluded] = useState(option?.inclusions ?? "");
  const [extras, setExtras] = useState(() =>
    (option?.extras ?? []).map((extra) => ({
      key: crypto.randomUUID(),
      name: extra.name,
      price: inputAmount(extra.price_paise),
    })),
  );
  const [deposit, setDeposit] = useState(inputAmount(option?.deposit_paise ?? null));
  const [terms, setTerms] = useState(option?.deposit_terms ?? "");
  const [note, setNote] = useState(option?.revision_note ?? "");
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    const el = dialog.current!;
    const trigger = el.isConnected ? document.activeElement : null;
    return () => {
      el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const el = dialog.current!;
    if (!visible || !el.isConnected) return;
    const sheet = el.parentElement?.closest("dialog");
    let cancelled = false;
    function show() {
      if (cancelled || !el.isConnected || el.open || (sheet && !sheet.open)) return;
      el.showModal();
      heading.current?.focus({ preventScroll: true });
    }
    // After a staff check, child effects run first. Let the sheet reopen
    // before putting the editor back on top.
    if (sheet && !sheet.open) queueMicrotask(show);
    else show();
    return () => {
      cancelled = true;
    };
  }, [visible]);

  function done() {
    setSubmitted(true);
    const amount_paise = amount(price);
    const deposit_paise = amount(deposit);
    if (
      amount_paise == null ||
      deposit_paise === undefined ||
      extras.some((extra) => !extra.name.trim() || amount(extra.price) === undefined)
    ) {
      requestAnimationFrame(() =>
        dialog.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return;
    }
    onDone({
      option_id: option?.option_id ?? crypto.randomUUID(),
      name: name.trim() || "Option " + number,
      amount_paise,
      gst: gst ? (gst as Gst) : null,
      inclusions: included.trim() || null,
      extras: extras.map((extra) => ({ name: extra.name.trim(), price_paise: amount(extra.price)! })),
      deposit_paise,
      deposit_terms: terms.trim() || null,
      revision_note: note.trim() || null,
    });
  }

  return (
    <dialog
      data-quote-editor=""
      ref={dialog}
      className={styles.editor}
      aria-label="Quote option"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
      }}
    >
      <MobileLayout
        header={
          <Header
            title="Quote option"
            titleRef={heading}
            onBack={onCancel}
            actions={<TextAction onClick={onCancel}>Cancel</TextAction>}
          />
        }
        bottom={<Button onClick={done}>Done</Button>}
      >
        <TextField
          label="Option name"
          value={name}
          placeholder={"Option " + number}
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          label="Quoted amount (₹)"
          inputMode="decimal"
          placeholder="Not quoted yet"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          error={
            amount(price) === undefined
              ? invalid
              : submitted && !price.trim()
                ? "Enter the quoted amount."
                : undefined
          }
        />
        <SelectField label="GST" value={gst} onChange={(e) => setGst(e.target.value)}>
          <option value="">Not discussed</option>
          {Object.entries(GST_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label="What’s included"
          rows={2}
          placeholder="Venues, services and guests"
          value={included}
          onChange={(e) => setIncluded(e.target.value)}
        />
        <div>
          <div className={styles.bar}>
            <h3>Optional extras and prices</h3>
            <TextAction
              onClick={() => setExtras([...extras, { key: crypto.randomUUID(), name: "", price: "" }])}
            >
              + Add extra
            </TextAction>
          </div>
          {extras.map((extra, i) => {
            const patch = (change: Partial<typeof extra>) =>
              setExtras(extras.map((row) => (row.key === extra.key ? { ...row, ...change } : row)));
            return (
              <div key={extra.key} className={styles.extra}>
                <TextField
                  label={"Extra " + (i + 1)}
                  value={extra.name}
                  error={submitted && !extra.name.trim() ? "Name this extra or remove it." : undefined}
                  onChange={(e) => patch({ name: e.target.value })}
                />
                <TextField
                  label={"Price " + (i + 1) + " (₹)"}
                  inputMode="decimal"
                  placeholder="Unknown"
                  value={extra.price}
                  error={amount(extra.price) === undefined ? invalid : undefined}
                  onChange={(e) => patch({ price: e.target.value })}
                />
                <TextAction
                  danger
                  aria-label={"Remove extra " + (i + 1)}
                  onClick={() => setExtras(extras.filter((row) => row.key !== extra.key))}
                >
                  Remove
                </TextAction>
              </div>
            );
          })}
        </div>
        <TextField
          label="Refundable deposit quoted (₹)"
          value={deposit}
          inputMode="decimal"
          error={amount(deposit) === undefined ? invalid : undefined}
          onChange={(e) => setDeposit(e.target.value)}
        />
        <TextAreaField
          label="Refundable deposit terms"
          rows={2}
          value={terms}
          onChange={(e) => setTerms(e.target.value)}
        />
        <TextAreaField
          label="Revision note · Staff only"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          hint="Change the amount above to revise the price."
        />
        <FormHint>Record payments in the booking app.</FormHint>
      </MobileLayout>
    </dialog>
  );
}
