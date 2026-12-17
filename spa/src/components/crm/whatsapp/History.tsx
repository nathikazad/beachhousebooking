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
  const [opener, setOpener] = useState<{ row: HTMLButtonElement; top: number }>();
  const visible = React.useContext(ModalVisibility);
  const { status, warning } = props.summary;
  function close() {
    // A recheck can reset the detached panel. Restore only the row that opened this history.
    const panel = opener?.row.closest<HTMLElement>('[role="tabpanel"]');
    if (panel && opener) panel.scrollTop += opener.row.getBoundingClientRect().top - opener.top;
    setOpener(undefined);
  }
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
          const row = event.currentTarget;
          row.focus({ preventScroll: true });
          setOpener({ row, top: row.getBoundingClientRect().top });
        }}
      >
        <FiChevronRight aria-hidden />
      </button>
      {opener && (
        <ModalVisibility.Provider value={visible && !checking}>
          <ConversationScreen {...props} onBack={close} />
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
        <h1 tabIndex={-1} ref={heading}>
          {name}
        </h1>
        <span className={s.brand}>
          <FaWhatsapp aria-hidden />
          <span>
            <span className={s.channel}>WhatsApp </span>demo
          </span>
        </span>
      </header>
      <ConversationBody summary={summary} detail={detail} />
    </ContactDialog>
  );
}

function watchSize(measure: () => void, ...elements: HTMLElement[]) {
  measure();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(measure);
  elements.forEach((element) => observer.observe(element));
  return () => observer.disconnect();
}

// Below this much reading space, move the details into the scroll area.
const minReadingHeightPx = 96;

function ConversationBody({ summary, detail }: Pick<Props, "summary" | "detail">) {
  const body = useRef<HTMLDivElement>(null);
  const info = useRef<HTMLDivElement>(null);
  const [inline, setInline] = useState(false);
  const shown = React.useContext(ModalVisibility);
  useLayoutEffect(() => {
    if (!shown) return;
    const area = body.current!;
    const context = info.current!;
    return watchSize(() => {
      if (area.clientHeight) setInline(area.clientHeight - context.offsetHeight < minReadingHeightPx);
    }, area, context);
  }, [inline, shown]);
  // Repeat the short warning above the messages. The full wording and sync time stay in the notices.
  const warning = [summary.shared && "Shared number", summary.warning?.split(" · ", 1)[0]]
    .filter(Boolean)
    .join(" · ");
  const notices = (
    <div className={s.info} ref={info}>
      <p className={s.detail}>{detail}</p>
      <div className={s.summary}>
        <span>{summary.messages.length ? summary.status : !summary.warning && "No outgoing messages"}</span>
        <span>
          <FiLock aria-hidden />
          Read only
        </span>
      </div>
      {summary.warning && <p className={s.warning}>{summary.warning}</p>}
      {summary.shared && <p className={s.warning}>Shared number · We can’t tell who sent a reply.</p>}
    </div>
  );
  return (
    <div ref={body} className={s.body}>
      {inline && warning && <p className={s.warning} aria-hidden="true">{warning}</p>}
      {!inline && notices}
      {summary.messages.length ? (
        <Messages summary={summary}>{inline && notices}</Messages>
      ) : (
        <div className={s.empty} tabIndex={0} role="region" aria-label="Conversation status">
          {inline && notices}
          <FaWhatsapp aria-hidden />
          <h2>{summary.warning ? "No history available" : "No messages yet"}</h2>
          <p>This demo only shows synthetic messages.</p>
        </div>
      )}
    </div>
  );
}

const pageSize = 6;
function Messages({
  summary: { messages, multipleLines },
  children,
}: {
  summary: HistorySummary;
  children: React.ReactNode;
}) {
  type Position =
    | { kind: "latest" }
    | { kind: "notices"; scrollTop: number }
    | { kind: "message"; bubble: HTMLElement; top: number; visibleHeight: number };
  const list = useRef<HTMLDivElement>(null);
  const shown = React.useContext(ModalVisibility);
  const position = useRef<Position>({ kind: "latest" });
  const viewport = useRef({ width: 0, height: 0, actionVisible: false });
  const [count, setCount] = useState(pageSize);
  const visible = messages.slice(-count);
  function inView(el: HTMLElement, row: HTMLElement) {
    const top = row.offsetTop - el.scrollTop;
    return top < el.clientHeight && top + row.offsetHeight > 0;
  }
  function measure(el: HTMLElement) {
    // Wheel scrolling can leave focus on a button the reader has scrolled past.
    const action = el.querySelector("button");
    viewport.current = {
      width: el.clientWidth,
      height: el.clientHeight,
      actionVisible: !!action && inView(el, action),
    };
  }
  function remember() {
    const el = list.current!;
    if (!shown || !el.clientHeight) return;
    // A resize can clamp scrollTop and emit scroll before the observer runs.
    if (el.clientWidth !== viewport.current.width || el.clientHeight !== viewport.current.height) return;
    measure(el);
    if (el.scrollHeight - el.clientHeight - el.scrollTop <= 1) {
      position.current = { kind: "latest" };
      return;
    }
    const bubble = Array.from(el.querySelectorAll<HTMLElement>("[data-direction]")).find(
      (row) => inView(el, row),
    );
    if (!bubble) {
      position.current = { kind: "notices", scrollTop: el.scrollTop };
      return;
    }
    const top = bubble.offsetTop - el.scrollTop;
    const visibleHeight = Math.min(el.clientHeight, top + bubble.offsetHeight) - Math.max(0, top);
    position.current = { kind: "message", bubble, top, visibleHeight };
  }
  useLayoutEffect(() => {
    if (!shown) return;
    const el = list.current!;
    return watchSize(() => {
      if (!el.clientHeight) return;
      const focused = viewport.current.actionVisible && el.querySelector<HTMLButtonElement>("button:focus");
      const saved = position.current;
      if (focused) el.scrollTop = focused.offsetTop;
      else if (saved.kind === "latest") el.scrollTop = el.scrollHeight - el.clientHeight;
      else if (saved.kind === "notices") el.scrollTop = saved.scrollTop;
      else {
        // Keep the same offset unless reflow would hide the entire message.
        const { bubble, visibleHeight } = saved;
        let { top } = saved;
        if (top + bubble.offsetHeight <= 0) top = Math.min(0, visibleHeight - bubble.offsetHeight);
        else if (top >= el.clientHeight) top = Math.max(0, el.clientHeight - visibleHeight);
        el.scrollTop = bubble.offsetTop - top;
      }
      measure(el);
    }, el);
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
      data-paged={messages.length > pageSize}
      tabIndex={0}
      ref={list}
      onScroll={remember}
    >
      {children}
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
