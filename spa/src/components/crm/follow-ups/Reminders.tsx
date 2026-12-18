import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { FiCheck, FiChevronRight, FiTrash2 } from "react-icons/fi";
import { Toast, TextAction, BottomSheet } from "../ui";
import { ModalVisibility } from "../ui/feedback";
import { saveFollowUp } from "../saveAssignment";
import type { FollowUpChange } from "../../../utils/lib/crm/contracts";
import { Editor, type EditingState, type SavedFollowUp, type Selection, type Task } from "./Editor";
import type { Session } from "./model";
import { useCompletionFocus } from "./useCompletionFocus";
import s from "./reminders.module.css";

export function useReminders(
  session: Session,
  rows: Task[],
  onChange: (receipt?: SavedFollowUp) => void,
  options: {
    disabled?: boolean;
    fromToday?: boolean;
    /** The event's current revision. Any later change ends the Undo window. */
    revision?: number;
    initial?: Selection;
    onEditingChange?: (state: EditingState) => void;
  },
) {
  const { disabled, fromToday, onEditingChange } = options;
  const [editing, edit] = useState(options.initial);
  const [revealed, reveal] = useState<string>();
  const [undo, setUndo] = useState<FollowUpChange>();
  const [retry, setRetry] = useState<{ command: FollowUpChange; attemptedAt: Date }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const undoButton = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const visible = useContext(ModalVisibility);
  const focus = useCompletionFocus(rows, disabled || !!undo || pending);
  useLayoutEffect(() => {
    if (!editing) onEditingChange?.(pending ? "pending" : retry ? "dirty" : "closed");
  }, [editing, pending, retry, onEditingChange]);
  // Restore only succeeds at the deletion's revision, so withdraw the offer
  // once something else (such as a Notes save) has changed the event.
  const revision = options.revision;
  useEffect(() => {
    if (undo && revision !== undefined && revision > undo.revision) setUndo(undefined);
  }, [undo, revision]);
  useEffect(() => {
    if (undo) {
      undoButton.current?.focus({ preventScroll: true });
      const timer = setTimeout(() => setUndo(undefined), 6000);
      return () => clearTimeout(timer);
    }
  }, [undo]);
  function saved(receipt: SavedFollowUp) {
    const { command, revision } = receipt;
    edit(undefined);
    setRetry(undefined);
    setError("");
    reveal(undefined);
    setUndo(
      command.operation === "delete"
        ? { ...command, revision, operation: "restore", request_id: crypto.randomUUID() }
        : undefined,
    );
    focus.afterSave(receipt);
    onChange(receipt);
  }
  async function send(command: FollowUpChange, attemptedAt = new Date()) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setUndo(undefined);
    setError("");
    const result = await saveFollowUp(session, command);
    busy.current = false;
    setPending(false);
    if (typeof result === "object") return saved({ command, revision: result.revision, attemptedAt });
    if (result === "retry") {
      setRetry({ command, attemptedAt });
      return;
    }
    setRetry(undefined);
    setError(
      result === "stale"
        ? "This event changed. Check the latest reminders."
        : "Couldn’t change this reminder. Check your access and try again.",
    );
    onChange();
  }
  const locked = disabled || pending || !!retry;
  useEffect(() => {
    if (!fromToday || (!retry && !pending)) return;
    function protect(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", protect);
    router.beforePopState?.(({ as }) => {
      if (as === router.asPath) return true;
      history.forward();
      if (visible && !pending && window.confirm("Discard the unconfirmed change and refresh Today?"))
        refresh();
      return false;
    });
    return () => {
      router.beforePopState?.(() => true);
      window.removeEventListener("beforeunload", protect);
    };
  });
  function refresh() {
    setRetry(undefined);
    onChange();
  }
  const controls = (
    <>
      {editing && (
        <Editor
          selection={editing}
          session={session}
          fromToday={!!fromToday}
          onEditingChange={onEditingChange}
          onDismiss={(refresh) => {
            edit(undefined);
            if (refresh) onChange();
          }}
          onSaved={saved}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {retry && (
        <BottomSheet open title="Check reminder" pending={pending} onDismiss={refresh}>
          <div role="alert" data-assignment="">
            Couldn’t confirm this change. Retry to check it or refresh your list.
          </div>
          <TextAction onClick={() => void send(retry.command, retry.attemptedAt)} disabled={pending}>
            Retry
          </TextAction>
          <TextAction disabled={pending} onClick={refresh}>
            Refresh
          </TextAction>
        </BottomSheet>
      )}
      {undo && (
        <Toast
          icon={<FiTrash2 aria-hidden className={s.bin} />}
          message="Reminder deleted"
          action={{ ref: undoButton, label: "Undo", onClick: () => void send(undo) }}
        />
      )}
    </>
  );
  function row(work: Task, eventId: string, revision: number, meta: string, late = false) {
    return (
      <ReminderRow
        key={work.id}
        work={work}
        meta={meta}
        late={late}
        disabled={locked}
        open={revealed === work.id}
        reveal={(open) => reveal(open ? work.id : undefined)}
        buttonRef={focus.rowRef(work.id)}
        onAction={(button, operation) => {
          focus.onOpen(button, work.id);
          reveal(undefined);
          setUndo(undefined);
          setError("");
          if (operation === "edit") edit({ eventId, revision, work });
          else
            void send({
              operation,
              event_id: eventId,
              revision,
              work_id: work.id,
              request_id: crypto.randomUUID(),
              item: null,
            });
        }}
      />
    );
  }
  function completed(work: Task, eventId: string, revision: number, meta: string) {
    return (
      <CompletedRow
        key={work.id}
        work={work}
        meta={meta}
        disabled={locked}
        onReopen={() => {
          reveal(undefined);
          setUndo(undefined);
          setError("");
          void send({
            operation: "reopen",
            event_id: eventId,
            revision,
            work_id: work.id,
            request_id: crypto.randomUUID(),
            item: null,
          });
        }}
      />
    );
  }
  return {
    row,
    completed,
    controls,
    editing: !!editing,
    locked,
    fallback: focus.fallback,
    add: (selection: Selection) => {
      setUndo(undefined);
      reveal(undefined);
      edit(selection);
    },
  };
}

export function ReminderRow({
  work,
  meta,
  late,
  disabled,
  open,
  reveal,
  onAction,
  buttonRef,
}: {
  work: Task;
  meta: string;
  late: boolean;
  disabled?: boolean;
  open: boolean;
  reveal: (open: boolean) => void;
  onAction: (button: HTMLButtonElement, operation: "complete" | "edit" | "delete") => void;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  const start = useRef<{ x: number; y: number }>();
  const swiped = useRef(false);
  return (
    <div className={s.row} data-open={open} data-late={late}>
      {!open && (
        <button
          disabled={disabled}
          className={s.circle}
          aria-label={"Complete " + work.task}
          onClick={(e) => onAction(e.currentTarget, "complete")}
        >
          <i />
        </button>
      )}
      <button
        disabled={disabled}
        className={s.body}
        ref={buttonRef}
        aria-haspopup="dialog"
        onPointerDown={(e) => {
          swiped.current = false;
          start.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerCancel={() => (start.current = undefined)}
        onPointerUp={(e) => {
          const origin = start.current;
          start.current = undefined;
          if (!origin) return;
          const dx = e.clientX - origin.x;
          if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(e.clientY - origin.y)) {
            swiped.current = true;
            reveal(dx < 0);
          }
        }}
        onClick={(e) => {
          if (swiped.current && e.detail) {
            swiped.current = false;
            return;
          }
          if (open) reveal(false);
          else onAction(e.currentTarget, "edit");
        }}
      >
        <span>
          {work.task}
          <small>{meta}</small>
        </span>
        {!open && <FiChevronRight aria-hidden />}
      </button>
      {open && (
        <button disabled={disabled} className={s.remove} onClick={(e) => onAction(e.currentTarget, "delete")}>
          <FiTrash2 aria-hidden />
          Delete
        </button>
      )}
    </div>
  );
}
export function CompletedRow({
  work,
  meta,
  disabled,
  onReopen,
}: {
  work: Task;
  meta: string;
  disabled?: boolean;
  onReopen: () => void;
}) {
  return (
    <div className={s.row}>
      <button
        disabled={disabled}
        className={s.checked}
        aria-label={"Mark " + work.task + " as not done"}
        onClick={onReopen}
      >
        <FiCheck aria-hidden />
      </button>
      <span className={s.body}>
        <span>
          <s>{work.task}</s>
          <small>{meta}</small>
        </span>
      </span>
    </div>
  );
}
