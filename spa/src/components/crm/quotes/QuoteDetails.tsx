import React, { useEffect, useRef, useState } from "react";
import { parseRupees, formatRupees } from "../../../utils/lib/crm/pricing";
import { latestQuote, type QuoteVersion } from "../../../utils/lib/crm/quoteHistory";
import { getEvent, type EventRecord } from "../../../utils/lib/crm/reads";
import { useCrmSession } from "../session";
import { BottomSheet, Button, TextAreaField, TextField } from "../ui";
import { useRepeatGuard } from "../intake/useRepeatGuard";
import { LegacyTerms, QuoteLine } from "./QuoteSummary";
import s from "./quotes.module.css";

function parseAmount(text: string) {
  try {
    return parseRupees(text, "amount_paise");
  } catch {
    return undefined;
  }
}

type Props = {
  event: Pick<EventRecord, "id" | "revision">;
  quote?: QuoteVersion;
  onSaved: (versionId: string, revision: number) => void;
  onDismiss: (refresh: boolean) => void;
  onPending: (value: boolean) => void;
};
type Review = { revision: number; quotes: QuoteVersion[] };

// Pin what the rep opened. A background read must never silently advance
// the revision or switch the offer underneath a correction.
export function QuoteDetails({ event, quote, onSaved, onDismiss, onPending }: Props) {
  const { client, staff, recheck } = useCrmSession();
  const [base] = useState({ revision: event.revision, quote });
  const [title, setTitle] = useState(base.quote?.title ?? "");
  const [price, setPrice] = useState(base.quote ? formatRupees(base.quote.amount_paise).slice(1) : "");
  const [notes, setNotes] = useState(base.quote?.notes ?? "");
  const [review, setReview] = useState<Review>();
  const [stale, setStale] = useState(false);
  const [retry, setRetry] = useState<string>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const active = useRef<AbortController>();
  const body = useRef<HTMLDivElement>(null);
  const guard = useRepeatGuard(body);
  useEffect(() => () => {
    active.current?.abort();
    active.current = undefined;
  }, []);

  const target = review && base.quote ? review.quotes[0] : base.quote;
  const amount = parseAmount(price);
  const unchanged = target && target.title === title.trim() && target.amount_paise === amount &&
    target.notes === (notes.trim() || null);
  const disabled = pending || (!stale && (!title.trim() || amount == null || unchanged));
  const locked = pending || !!retry;

  async function save() {
    if (active.current || disabled) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    // Session refresh can hang before fetch starts. Bound that wait too.
    const deadline = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(Error("Timed out")), { once: true });
    });
    active.current = controller;
    setError("");
    setPending(true);
    onPending(true);
    const requestId = retry ?? crypto.randomUUID();
    let submitted = false;
    function denied() {
      setError("Check your staff access before trying again.");
      void recheck();
    }
    try {
      const { data: { session }, error } = await Promise.race([client.auth.getSession(), deadline]);
      if (!active.current) return;
      if (error || !session || session.user.id !== staff.auth_user_id) return denied();
      if (stale) {
        const latest = await Promise.race([getEvent(client, event.id, controller.signal), deadline]);
        if (!active.current) return;
        if (!latest) return denied();
        const current = base.quote && latestQuote(latest, base.quote.id);
        if (base.quote && !current) {
          setError("This quote is unavailable. Close the editor and refresh the event.");
          return;
        }
        setReview({ revision: latest.revision, quotes: current ? [current] : latest.quotes });
        setStale(false);
        return;
      }
      submitted = true;
      const response = await fetch("/api/crm/events/quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token },
        body: JSON.stringify({
          eventId: event.id,
          revision: review?.revision ?? base.revision,
          request_id: requestId,
          previous_version_id: target?.id ?? null,
          amount_paise: amount,
          title: title.trim(),
          notes: notes.trim() || null,
        }),
        signal: controller.signal,
      });
      if (!active.current) return;
      if (response.status === 401 || response.status === 403) return denied();
      if (response.status === 413) return setError("Shorten your title or notes and try again.");
      const result = await response.json();
      if (!active.current) return;
      if (response.ok && result?.versionId && Number.isInteger(result.revision)) {
        onSaved(result.versionId, result.revision);
        return;
      }
      if (response.status === 409 && result?.kind === "stale") {
        setRetry(undefined);
        setStale(true);
        setReview(undefined);
        return;
      }
      if (response.status === 409 && result?.kind === "changed_retry")
        return setError("This save differs from an earlier one. Close and check the saved quotes.");
      if (response.status === 400) return setError("Check the title and amount and try again.");
      throw Error("Save not confirmed");
    } catch (error) {
      if (!active.current) return;
      if (error && typeof error === "object" && "code" in error &&
          ["42501", "PGRST301", "PGRST303"].includes(String(error.code))) return denied();
      if (submitted) setRetry(requestId);
      setError(submitted ? "Couldn’t confirm the save. Your edits are here." : "Couldn’t check the event. Try again.");
    } finally {
      clearTimeout(timer);
      if (active.current) {
        active.current = undefined;
        setPending(false);
        onPending(false);
      }
    }
  }

  return (
    <BottomSheet open title={base.quote ? "Edit quote" : "Add quote"} cancelLabel="Cancel"
      pending={pending} onDismiss={() => onDismiss(!!(retry || review || stale))}>
      <div ref={body} className={s.fields}>
        <TextField label="Title" placeholder="e.g. Blue House with DJ" value={title}
          required disabled={locked} onChange={(e) => setTitle(e.target.value)} />
        <TextField label="Amount (₹)" inputMode="decimal" placeholder="Enter amount" value={price}
          required disabled={locked} onChange={(e) => setPrice(e.target.value)}
          error={amount === undefined ? "Enter ₹0 or more with up to two decimal places." : undefined} />
        <TextAreaField label="Notes · Optional" rows={3} value={notes}
          disabled={locked} onChange={(e) => setNotes(e.target.value)} />
        {target && <LegacyTerms item={target} />}
        {stale && <p role="alert" className={s.error}>This event changed. Review the saved quotes before trying again.</p>}
        {review && <div className={s.review} role="status">
          <strong>{base.quote ? "Currently saved" : "Saved quotes"}</strong>
          {review.quotes.length === 0 && "No quotes yet"}
          {review.quotes.map((item) => <QuoteLine key={item.id} item={item} />)}
        </div>}
        {error && <p role="alert" className={s.error}>{error}</p>}
        <Button pending={pending} disabled={disabled} onClick={(e) => { guard(e); void save(); }}>
          {stale ? (pending ? "Checking…" : "Review saved quotes") : pending ? "Saving…" :
            retry ? "Try again" : base.quote ? "Save changes" : "Save quote"}
        </Button>
      </div>
    </BottomSheet>
  );
}
