import React, { useLayoutEffect, useRef, useState } from "react";
import { FiChevronRight, FiLock } from "react-icons/fi";
import { FaWhatsapp } from "react-icons/fa";
import { ContactDialog, type ContactHistory } from "../contacts/controls";
import {
  messageDay,
  messageTime,
  type HistorySummary,
  historyFor,
  localExamples,
} from "../../../utils/lib/crm/whatsapp";
import { IconButton, TextAction } from "../ui";
import { ModalVisibility } from "../ui/feedback";
import s from "./history.module.css";

type Props = { name: string; detail: string; summary: HistorySummary };

export function demoHistory(examples = localExamples()): ContactHistory {
  return (event, checking) => {
    const history = historyFor(event, examples);
    return {
      heading: history.size > 0 && <small>WhatsApp demo · Synthetic messages</small>,
      row(id, name, detail) {
        const summary = history.get(id);
        if (!summary) return;
        return {
          shared: summary.shared,
          caption: checking ? "Checking history…" : <HistoryCaption summary={summary} />,
          button: <HistoryButton name={name} detail={detail} summary={summary} checking={checking} />,
        };
      },
    };
  };
}

function HistoryCaption({ summary }: { summary: HistorySummary }) {
  return (
    <>
      {summary.status && (
        <span className={s.caption} data-empty={!summary.messages.length}>
          <FaWhatsapp aria-hidden /> {summary.status}
        </span>
      )}
      {summary.warning && <span className={s.warning}>{summary.warning}</span>}
    </>
  );
}

function HistoryButton({ checking, ...props }: Props & { checking: boolean }) {
  const [open, setOpen] = useState(false);
  const visible = React.useContext(ModalVisibility);
  const { status, warning } = props.summary;
  return (
    <>
      <button
        type="button"
        disabled={checking}
        aria-label={[
          `WhatsApp history for ${props.name}`,
          props.summary.shared && "Shared number",
          !checking && status,
          !checking && warning,
        ]
          .filter(Boolean)
          .join(" · ")}
        onClick={(event) => {
          // A tap doesn't focus a button in every browser. Modal returns here on close.
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      >
        <FiChevronRight aria-hidden />
      </button>
      {open && (
        <ModalVisibility.Provider value={visible && !checking}>
          <ConversationScreen {...props} onBack={() => setOpen(false)} />
        </ModalVisibility.Provider>
      )}
    </>
  );
}

function ConversationScreen({ name, detail, summary, onBack }: Props & { onBack: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <ContactDialog
      title={"WhatsApp history for " + name}
      heading={heading}
      className={s.dialog}
      onBack={onBack}
    >
      <header className={s.header}>
        <IconButton icon="back" label="Back" onClick={onBack} />
        <div>
          <h1 tabIndex={-1} ref={heading}>
            {name}
          </h1>
          <span>{detail}</span>
        </div>
        <span className={s.brand}>
          <FaWhatsapp aria-hidden />
          WhatsApp demo
        </span>
      </header>
      <div className={s.summary}>
        <span>{summary.messages.length ? summary.status : !summary.warning && "No outgoing messages"}</span>
        <span>
          <FiLock aria-hidden />
          Read only
        </span>
      </div>
      {summary.warning && <p className={s.warning}>{summary.warning}</p>}
      {summary.shared && <p className={s.warning}>Shared number · We can’t tell who sent a reply.</p>}
      {summary.messages.length ? (
        <Messages summary={summary} />
      ) : (
        <div className={s.empty} tabIndex={0}>
          <FaWhatsapp aria-hidden />
          <h2>{summary.warning ? "No history available" : "No messages yet"}</h2>
          <p>This demo only shows synthetic messages.</p>
        </div>
      )}
    </ContactDialog>
  );
}

const pageSize = 6;
function Messages({ summary: { messages, multipleLines } }: { summary: HistorySummary }) {
  const list = useRef<HTMLDivElement>(null);
  const shown = React.useContext(ModalVisibility);
  const anchor = useRef<{ bubble: HTMLElement; top: number } | null>(null);
  const size = useRef({ width: 0, height: 0 });
  const [count, setCount] = useState(pageSize);
  const visible = messages.slice(-count);
  // Follow the newest message until the reader scrolls away. A bubble stays
  // identifiable when lines rewrap, day headings change or the paging button goes away.
  function remember() {
    const el = list.current!;
    if (!shown || !el.clientHeight) return;
    // A resize can clamp scrollTop and emit scroll before the observer runs.
    if (el.clientWidth !== size.current.width || el.clientHeight !== size.current.height) return;
    const atEnd = el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
    const bubble = !atEnd && Array.from(el.querySelectorAll<HTMLElement>("[data-direction]"))
      .find((row) => row.offsetTop + row.offsetHeight > el.scrollTop);
    anchor.current = bubble ? { bubble, top: bubble.offsetTop - el.scrollTop } : null;
  }
  useLayoutEffect(() => {
    if (!shown) return;
    const el = list.current!;
    function restore() {
      if (!el.clientHeight) return;
      size.current = { width: el.clientWidth, height: el.clientHeight };
      const saved = anchor.current;
      if (el.querySelector("button:focus")) el.scrollTop = 0;
      else if (saved) el.scrollTop = saved.bubble.offsetTop - saved.top;
      else el.scrollTop = el.scrollHeight - el.clientHeight;
    }
    restore();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(restore);
    observer.observe(el);
    return () => observer.disconnect();
  }, [shown, count]);
  function earlier() {
    remember();
    list.current!.focus({ preventScroll: true });
    setCount(count + pageSize);
  }
  return (
    <div
      className={s.messages}
      role="region"
      aria-label="Messages"
      tabIndex={0}
      ref={list}
      onScroll={remember}
    >
      {count < messages.length && <TextAction onClick={earlier}>Load earlier messages</TextAction>}
      {visible.map((message, index) => {
        const day = messageDay(message.at);
        const outgoing = message.direction === "outgoing";
        return (
          <React.Fragment key={message.id}>
            {(!index || messageDay(visible[index - 1].at) !== day) && <h2 className={s.day}>{day}</h2>}
            <div className={s.bubble} data-direction={message.direction}>
              <p>{message.body}</p>
              <small>
                <span className="sr-only">{outgoing ? "Outgoing" : "Incoming"} · </span>
                {outgoing && message.staff + " · "}
                {outgoing && !message.verified && "Recipient unconfirmed · "}
                {multipleLines && message.line + " · "}
                <time dateTime={message.at}>{messageTime(message.at)}</time>
              </small>
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
}
