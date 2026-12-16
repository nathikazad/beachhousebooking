import React, { useEffect, useRef, useState } from "react";
import { actionLabel } from "../../../utils/lib/crm/labels";
import { isOpenStage, type QuoteSentCommand } from "../../../utils/lib/crm/contracts";
import type { QuoteSentResult } from "../../../utils/lib/crm/quoteSent.server";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { staffLabel } from "../../../utils/lib/crm/workspace";
import { useCrmSession } from "../session";
import { BottomSheet, Button, ReviewRow, TextAction } from "../ui";
import s from "./quoteSent.module.css";

type Props = {
  event: Pick<EventRecord, "id" | "stage" | "revision" | "owner" | "follow_ups">;
  disabled?: boolean;
  onChanged: (committed: boolean) => void | Promise<void>;
};
type Session = ReturnType<typeof useCrmSession>;
type ResponseState = QuoteSentResult | { kind: "stale" | "denied" | "uncertain" };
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
    if (response.status === 409) return { kind: "stale" };
    if (response.ok) {
      const result = await response.json();
      if (command.mode === "preview" && (result?.kind === "preview" || result?.kind === "missing"))
        return result;
      if (command.mode === "confirm" && result?.kind === "saved" && typeof result.id === "string")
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
      <strong>{preview.amount}</strong>
      {preview.terms.map(({ label, value }, i) => (
        <ReviewRow key={i} label={label} value={value} />
      ))}
      <div className={s.work}>
        <ReviewRow label="Owner" value={staffLabel(event.owner.display_name)} />
        {next && (
          <ReviewRow
            label="Next step"
            value={actionLabel(next.action) + " · " + indiaTime.format(new Date(next.due_at))}
          />
        )}
      </div>
    </div>
  );
}

type Sheet =
  | { kind: "loading" | "missing" | "stale" | "failed" | "denied" }
  | { kind: "review"; preview: Preview; requestId: string; uncertain?: boolean };

export function MarkQuoteSent(props: Props) {
  const session = useCrmSession();
  if (!isOpenStage(props.event.stage)) return null;
  return <QuoteAction {...props} key={session.staff.id + props.event.id} session={session} />;
}

function QuoteAction({ event, onChanged, session, disabled }: Props & { session: Session }) {
  const [sheet, setSheet] = useState<Sheet>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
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

  function close() {
    if (saving.current) return;
    attempt.current++;
    setSheet(undefined);
    if (sheet?.kind === "stale" || (sheet?.kind === "review" && sheet.uncertain)) void refresh(false);
  }

  async function refresh(saved: boolean) {
    try {
      await onChanged(saved);
    } catch {
      setMessage(
        saved ? "Quote recorded. Reload to see the latest details." : "Reload to see the latest details.",
      );
    }
  }

  async function open() {
    const current = ++attempt.current;
    original.current = event;
    setMessage("");
    setSheet({ kind: "loading" });
    const result = await request(session, { mode: "preview", eventId: event.id, revision: event.revision });
    if (attempt.current !== current) return;
    if (result.kind === "preview") {
      setSheet({ kind: "review", preview: result, requestId: crypto.randomUUID() });
    } else if (result.kind === "denied") {
      setSheet({ kind: "denied" });
      void session.recheck();
    } else {
      setSheet({ kind: result.kind === "missing" || result.kind === "stale" ? result.kind : "failed" });
    }
  }

  async function confirm() {
    if (saving.current || sheet?.kind !== "review") return;
    const current = attempt.current;
    saving.current = true;
    setPending(true);
    const result = await request(session, {
      mode: "confirm",
      eventId: original.current.id,
      revision: original.current.revision,
      request_id: sheet.requestId,
      fingerprint: sheet.preview.fingerprint,
    });
    if (attempt.current !== current) return;
    saving.current = false;
    setPending(false);
    if (result.kind === "saved") {
      setSheet(undefined);
      setMessage("Quote recorded in Progress updates.");
      await refresh(true);
    } else if (result.kind === "denied") {
      setSheet({ kind: "denied" });
      void session.recheck();
    } else if (result.kind === "stale") {
      setSheet({ kind: "stale" });
    } else {
      setSheet({ ...sheet, uncertain: true });
    }
  }

  const label = event.stage === "quote_sent" ? "Record revised quote" : "Mark quote as sent";
  return (
    <>
      <TextAction disabled={disabled} onClick={open}>
        {label}
      </TextAction>
      {message && <p role="status">{message}</p>}
      <BottomSheet open={!!sheet} title={label} onDismiss={close} pending={pending}>
        {sheet?.kind === "loading" && <p role="status">Checking the current quote…</p>}
        {sheet?.kind === "failed" && (
          <>
            <p role="alert">Couldn’t load the quote. Check your connection.</p>
            <Button onClick={open}>Try again</Button>
          </>
        )}
        {sheet?.kind === "missing" && <p>Save an estimate or select a quote option first.</p>}
        {sheet?.kind === "denied" && <p role="alert">Check your staff access and try again.</p>}
        {sheet?.kind === "stale" && (
          <p role="alert">This event changed. Review the latest quote before saving.</p>
        )}
        {sheet?.kind === "review" && (
          <>
            <Offer event={original.current} preview={sheet.preview} />
            {sheet.uncertain && <p role="alert">Couldn’t confirm the save. Retry to check the same quote.</p>}
            <Button onClick={confirm} pending={pending}>
              {pending ? "Saving…" : sheet.uncertain ? "Retry save" : "Mark as sent"}
            </Button>
          </>
        )}
        <Button tone="secondary" data-sent-quote disabled={pending} onClick={close}>
          {sheet?.kind === "stale"
            ? "Refresh event"
            : sheet?.kind === "review" && sheet.uncertain
              ? "Close"
              : "Cancel"}
        </Button>
      </BottomSheet>
    </>
  );
}
