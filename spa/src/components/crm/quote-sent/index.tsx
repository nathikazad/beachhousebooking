import React, { useEffect, useRef, useState } from "react";
import { type QuoteSentCommand, type QuoteSentResult } from "../../../utils/lib/crm/contracts";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { staffLabel } from "../../../utils/lib/crm/workspace";
import { QuoteLine } from "../quotes/QuoteSummary";
import { useCrmSession } from "../session";
import { BottomSheet, Button, ReviewRow, TextAction } from "../ui";
import s from "./quoteSent.module.css";

type Props = {
  event: Pick<EventRecord, "id" | "stage" | "revision" | "owner" | "follow_ups" | "quotes">;
  disabled?: boolean;
  onEdit?: (button: HTMLButtonElement, item: EventRecord["quotes"][number]) => void;
  onChanged: (committed: boolean, trigger: HTMLButtonElement | null) => void;
};
type Session = ReturnType<typeof useCrmSession>;
type ResponseState = QuoteSentResult | { kind: "stale" | "denied" | "invalid" | "uncertain" };
type Preview = Extract<QuoteSentResult, { kind: "preview" }>;

async function request({ client, staff }: Session, command: QuoteSentCommand): Promise<ResponseState> {
  try {
    const { data, error } = await client.auth.getSession();
    const session = data.session;
    if (error || !session || session.user.id !== staff.auth_user_id) return { kind: "denied" };
    const response = await fetch("/api/crm/quote-sent", {
      method: "POST",
      headers: { Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(30000),
    });
    if (response.status === 401 || response.status === 403) return { kind: "denied" };
    if (response.status === 400) return { kind: "invalid" };
    if (response.status === 409) return { kind: "stale" };
    if (response.ok) {
      const result = await response.json();
      if (command.mode === "preview" && (result?.kind === "preview" || result?.kind === "missing"))
        return result;
      if (
        result?.kind === "saved" &&
        typeof result.id === "string" &&
        (command.mode === "confirm" || (command.retry_id && result.replayed === true))
      )
        return result;
    }
  } catch {
    // A missing response after confirmation can still mean the write committed.
  }
  return { kind: "uncertain" };
}

const indiaTime = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});
export function dismissSentQuote() {
  const dialog = document.querySelector("[data-sent-quote]")?.closest("dialog[open]");
  if (!dialog) return false;
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}

function Offer({ event, preview }: Pick<Props, "event"> & { preview: Preview }) {
  const next = event.follow_ups.find((item) => !item.completed_at);
  return (
    <div className={s.offer}>
      <p>Confirm what you already shared with the customer. This won’t send a message.</p>
      <ReviewRow label="Event quote" value={<strong>{preview.amount}</strong>} />
      {preview.terms.map(({ label, value }, i) => (
        <ReviewRow key={i} label={label} value={value} />
      ))}
      <div className={s.work}>
        <ReviewRow label="Owner" value={staffLabel(event.owner.display_name)} />
        {next && (
          <ReviewRow
            label="Next step"
            value={next.task + " · " + indiaTime.format(new Date(next.due_at))}
          />
        )}
      </div>
    </div>
  );
}

type Sheet =
  | { kind: "pick" | "loading" | "missing" | "stale" | "denied" | "invalid" }
  | { kind: "failed"; versionId?: string }
  | { kind: "review"; preview: Preview; versionId: string; checked: boolean };

type Retry = { id: string; versionId?: string };

function restoreRetry(scope: string): Retry | undefined {
  try {
    const [versionId, id] = sessionStorage.getItem(scope)?.split(":") ?? [];
    const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
    if (uuid.test(versionId) && !id) return { id: versionId }; // Pre-upgrade receipt only.
    if (uuid.test(versionId) && uuid.test(id)) return { id, versionId };
  } catch {
    // Tab storage can be disabled.
  }
}

export function MarkQuoteSent(props: Props) {
  const session = useCrmSession();
  if (props.event.stage !== "quote_sent") return null;
  const scope = "crm-quote-sent:" + session.staff.id + ":" + props.event.id;
  return <QuoteAction {...props} key={scope} scope={scope} session={session} />;
}

function QuoteAction({
  event,
  onChanged,
  onEdit,
  session,
  disabled,
  scope,
}: Props & { session: Session; scope: string }) {
  const [sheet, setSheet] = useState<Sheet>();
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(() => restoreRetry(scope));
  const [saved, setSaved] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const attempt = useRef(0);
  const saving = useRef(false);
  // Pin the event revision and the displayed work to the opening review.
  const original = useRef(event);
  useEffect(
    () => () => {
      attempt.current++;
    },
    [],
  );

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 3000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  function remember(receipt?: Retry) {
    setRetry(receipt);
    try {
      if (receipt) sessionStorage.setItem(scope, receipt.versionId + ":" + receipt.id);
      else sessionStorage.removeItem(scope);
    } catch {
      // Keep the ID in memory across dismissal even without tab storage.
    }
  }

  // A verified return may refresh the event under a pinned preview. Require
  // a fresh review before opening a different price. Recover pending receipts
  // against the original revision even if the event has since changed.
  const stale = sheet?.kind === "stale" || sheet?.kind === "missing" ||
    (!!sheet && !retry && original.current.revision !== event.revision);

  function close() {
    if (saving.current) return;
    attempt.current++;
    setSheet(undefined);
    if (stale || (sheet?.kind === "review" && retry)) onChanged(false, trigger.current);
  }

  function recorded() {
    remember();
    setSheet(undefined);
    setSaved(true);
    onChanged(true, trigger.current);
  }

  function open() {
    original.current = event;
    setSaved(false);
    if (retry) return void preview(retry.versionId);
    if (event.quotes.length === 1) return void preview(event.quotes[0].id);
    setSheet({ kind: "pick" });
  }

  async function preview(versionId?: string) {
    const current = ++attempt.current;
    setSheet({ kind: "loading" });
    const result = await request(session, {
      mode: "preview",
      eventId: original.current.id,
      revision: original.current.revision,
      versionId,
      retry_id: retry?.id,
    });
    if (attempt.current !== current) return;
    if (result.kind === "saved") return recorded();
    if (result.kind === "preview") {
      if (!versionId) return setSheet({ kind: "failed" });
      return setSheet({ kind: "review", preview: result, versionId, checked: !!retry });
    }
    if (result.kind === "missing" && !versionId) {
      remember();
      return setSheet({ kind: "pick" });
    }
    if (result.kind === "uncertain") return setSheet({ kind: "failed", versionId });
    if (retry && result.kind !== "denied") remember();
    setSheet({ kind: result.kind });
    if (result.kind === "denied") void session.recheck();
  }

  async function confirm() {
    if (saving.current || stale || sheet?.kind !== "review") return;
    const current = attempt.current;
    saving.current = true;
    if (sheet.checked) setSheet({ ...sheet, checked: false });
    setPending(true);
    // A reload can interrupt even the first response. Never persist the offer.
    const requestId = retry?.id ?? crypto.randomUUID();
    remember({ id: requestId, versionId: sheet.versionId });
    const result = await request(session, {
      mode: "confirm",
      versionId: sheet.versionId,
      eventId: original.current.id,
      revision: original.current.revision,
      request_id: requestId,
      fingerprint: sheet.preview.fingerprint,
    });
    if (attempt.current !== current) return;
    saving.current = false;
    setPending(false);
    if (result.kind === "saved") return recorded();
    if (result.kind === "denied") {
      // A denied retry says nothing about the original attempt.
      if (!retry) remember();
      setSheet({ kind: "denied" });
      void session.recheck();
    } else if (result.kind === "stale" || result.kind === "invalid") {
      remember();
      setSheet({ kind: result.kind });
    }
  }

  if (!event.quotes.length && !sheet && !retry) return null;
  const selected = sheet?.kind === "review" && original.current.quotes.find((q) => q.id === sheet.versionId);
  const label = "Record shared price";
  return (
    <>
      {retry && !sheet && <p role="status">The previous quote may already be recorded.</p>}
      <TextAction ref={trigger} disabled={disabled} onClick={open}>
        {retry ? "Check quote save" : label}
      </TextAction>
      {saved && <p role="status">Quote recorded in Progress updates.</p>}
      <BottomSheet open={!!sheet} title={label} onDismiss={close} pending={pending}>
        {sheet?.kind === "pick" && !stale && (
          <>
            <p>Which quote did you share?</p>
            {original.current.quotes.map((item) => (
              <button key={item.id} type="button" className={s.pick} onClick={() => preview(item.id)}>
                <QuoteLine item={item} />
              </button>
            ))}
          </>
        )}
        {sheet?.kind === "loading" && <p role="status">Checking the current quote…</p>}
        {sheet?.kind === "failed" && !stale && (
          <>
            <p role="alert">Couldn’t load the quote. Check your connection.</p>
            <Button onClick={() => preview(sheet.versionId)}>Try again</Button>
          </>
        )}
        {sheet?.kind === "denied" && <p role="alert">Check your staff access and try again.</p>}
        {sheet?.kind === "invalid" && (
          <p role="alert">Request rejected. Review the quote before trying again.</p>
        )}
        {stale && (
          <p role="alert">This event changed. Refresh and review the saved quotes.</p>
        )}
        {sheet?.kind === "review" && !stale && (
          <>
            <Offer event={original.current} preview={sheet.preview} />
            {onEdit && selected && !retry && !disabled && !pending && (
              <TextAction onClick={() => {
                close();
                if (trigger.current) onEdit(trigger.current, selected);
              }}>
                Edit quote
              </TextAction>
            )}
            {retry && !pending && (
              <p role="alert">Couldn’t confirm the save. Review the quote above before retrying.</p>
            )}
            {sheet.checked && original.current.quotes.length > 1 && !pending && (
              <TextAction onClick={() => {
                // The server found no prior receipt. Any later write to this
                // event invalidates the pinned revision before another save.
                remember();
                setSheet({ kind: "pick" });
              }}>
                Choose another quote
              </TextAction>
            )}
            <Button onClick={confirm} pending={pending}>
              {pending ? "Saving…" : retry ? "Retry save" : "Mark as sent"}
            </Button>
          </>
        )}
        <Button tone="secondary" data-sent-quote disabled={pending} onClick={close}>
          {stale
            ? "Refresh event"
            : sheet?.kind === "review" && retry && !pending
              ? "Close review"
              : "Cancel"}
        </Button>
      </BottomSheet>
    </>
  );
}
