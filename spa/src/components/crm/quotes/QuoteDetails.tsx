import { ViewOriginals } from "../photos/DraftOriginals";
import React, { useEffect, useId, useRef, useState } from "react";
import { parseRupees, formatRupees } from "../../../utils/lib/crm/pricing";
import { GST_LABELS, type Gst, type Quote } from "../../../utils/lib/crm/quotes";
import { Modal } from "../ui/feedback";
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
function amount(value: string, path: "amount_paise" | "price_paise" | "deposit_paise" = "amount_paise") {
  try {
    return parseRupees(value, path);
  } catch {
    return undefined;
  }
}
const invalid = "Enter ₹0 or more with up to two decimal places.";

export function dismissQuoteDialog() {
  const dialog = document.querySelector<HTMLDialogElement>("dialog[data-quote-editor][open]");
  if (!dialog) return false;
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}

type Props = {
  quote?: Quote;
  firstInput?: string;
  previousNote?: string | null;
  onDone: (item: Quote) => void;
  onClear?: () => void;
  onCancel: () => void;
};

// The surrounding budget and notes remain mounted and inert. Only the
// explicit action at the bottom can commit this editor's local changes.
export function QuoteDetails({ quote, firstInput, previousNote, onDone, onCancel, onClear }: Props) {
  // Verification detaches the private DOM without unmounting this draft.
  // Its input has not reached the budget form until the rep presses Done.
  useEffect(() => {
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // An unmatched form ID keeps native controls independent of the surrounding
  // intake form so Enter on GST can keep its native selection behavior.
  const detached = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const amountField = useRef<HTMLInputElement>(null);
  const [price, setPrice] = useState(firstInput ?? inputAmount(quote?.amount_paise ?? null));
  const [gst, setGst] = useState(quote?.gst ?? "");
  const [included, setIncluded] = useState(quote?.inclusions ?? "");
  const [extras, setExtras] = useState(() =>
    (quote?.extras ?? []).map((extra) => ({
      key: crypto.randomUUID(),
      name: extra.name,
      price: inputAmount(extra.price_paise),
    })),
  );
  const [deposit, setDeposit] = useState(inputAmount(quote?.deposit_paise ?? null));
  const [terms, setTerms] = useState(quote?.deposit_terms ?? "");
  const [other, setOther] = useState(quote?.other_terms ?? "");
  const [note, setNote] = useState(quote?.revision_note ?? "");
  const [submitted, setSubmitted] = useState(false);

  const clearing = !!onClear && !price.trim();
  function done() {
    if (clearing) return onClear();
    setSubmitted(true);
    const amount_paise = amount(price);
    const deposit_paise = amount(deposit, "deposit_paise");
    if (
      amount_paise == null ||
      deposit_paise === undefined ||
      extras.some((extra) => !extra.name.trim() || amount(extra.price, "price_paise") === undefined)
    ) {
      requestAnimationFrame(() =>
        heading.current?.closest("dialog")?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
      return;
    }
    onDone({
      amount_paise,
      gst: gst ? (gst as Gst) : null,
      inclusions: included.trim() || null,
      extras: extras.map((extra) => ({
        name: extra.name.trim(),
        price_paise: amount(extra.price, "price_paise")!,
      })),
      deposit_paise,
      deposit_terms: terms.trim() || null,
      other_terms: other.trim() || null,
      revision_note: note.trim() || null,
    });
  }

  return (
    <Modal
      data-quote-editor=""
      initialFocus={firstInput === undefined ? heading : amountField}
      className={styles.editor}
      aria-label="Quote details"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <MobileLayout
        header={
          <Header
            title="Quote details"
            titleRef={heading}
            onBack={onCancel}
            actions={<TextAction onClick={onCancel}>Cancel</TextAction>}
          />
        }
        bottom={<Button onClick={done}>{clearing ? "Clear quote" : quote ? "Done" : "Save"}</Button>}
      >
        <ViewOriginals />
        <TextField
          form={detached}
          ref={amountField}
          label="Quoted amount (₹)"
          inputMode="decimal"
          placeholder="Not quoted yet"
          hint={clearing ? "Clearing the quote also clears its terms from this draft." : undefined}
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          error={
            amount(price) === undefined
              ? invalid
              : submitted && !price.trim() && !clearing
                ? "Enter the quoted amount."
                : undefined
          }
        />
        <SelectField form={detached} label="GST" value={gst} onChange={(e) => setGst(e.target.value)}>
          <option value="">Not discussed</option>
          {Object.entries(GST_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          form={detached}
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
                  form={detached}
                  label={"Extra " + (i + 1)}
                  value={extra.name}
                  error={submitted && !extra.name.trim() ? "Name this extra or remove it." : undefined}
                  onChange={(e) => patch({ name: e.target.value })}
                />
                <TextField
                  form={detached}
                  label={"Price " + (i + 1) + " (₹)"}
                  inputMode="decimal"
                  placeholder="Unknown"
                  value={extra.price}
                  error={amount(extra.price, "price_paise") === undefined ? invalid : undefined}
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
          form={detached}
          label="Refundable deposit quoted (₹)"
          value={deposit}
          inputMode="decimal"
          error={amount(deposit, "deposit_paise") === undefined ? invalid : undefined}
          onChange={(e) => setDeposit(e.target.value)}
        />
        <TextAreaField
          form={detached}
          label="Refundable deposit terms"
          rows={2}
          value={terms}
          onChange={(e) => setTerms(e.target.value)}
        />
        <TextAreaField
          form={detached}
          label="Other terms"
          rows={2}
          value={other}
          onChange={(e) => setOther(e.target.value)}
        />
        {previousNote && (
          <FormHint>Staff note on the saved quote · {previousNote}</FormHint>
        )}
        <TextAreaField
          form={detached}
          label={previousNote ? "Note for this change · Staff only" : "Notes from the quote · Staff only"}
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <FormHint>Record payments in the booking app.</FormHint>
      </MobileLayout>
    </Modal>
  );
}
