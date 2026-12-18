import { useContext, useEffect, useRef, useState } from "react";
import { ModalVisibility } from "../ui/feedback";
import { restoreFocus } from "../ui/layout";
import type { SavedFollowUp } from "./Editor";

type Position = { id: string; index: number; next?: string; previous?: string };

// The modal normally restores its opener. Completion removes that button,
// and event details briefly disable the remaining rows during the refresh.
export function useCompletionFocus(rows: { id: string }[], disabled = false) {
  const visible = useContext(ModalVisibility);
  const opener = useRef<Position>();
  const [position, setPosition] = useState<Position>();
  const row = useRef<HTMLButtonElement>(null);
  const fallback = useRef<HTMLParagraphElement>(null);
  const target =
    position &&
    (rows.find((item) => item.id === position.next) ??
      rows.find((item) => item.id === position.previous) ??
      rows[Math.min(position.index, rows.length - 1)]);

  useEffect(() => {
    if (position === undefined || disabled || !visible) return;
    setPosition(undefined);
    if (document.activeElement === document.body) restoreFocus(row.current ?? fallback.current);
  }, [position, disabled, visible]);

  function onOpen(button: HTMLButtonElement, id: string) {
    button.focus({ preventScroll: true });
    // A refresh can remove the opener before a retry confirms completion.
    const index = rows.findIndex((item) => item.id === id);
    opener.current =
      index < 0
        ? undefined
        : {
            id,
            index,
            next: rows[index + 1]?.id,
            previous: rows[index - 1]?.id,
          };
  }

  function afterSave({ command }: SavedFollowUp) {
    // An unchecked reminder leaves Completed. Follow it back to the open list.
    if (command.operation === "reopen") setPosition({ id: command.work_id, index: 0, next: command.work_id });
    else if (
      (command.operation === "complete" || command.operation === "delete") &&
      command.work_id === opener.current?.id
    )
      setPosition(opener.current);
  }

  return { onOpen, afterSave, fallback, rowRef: (id: string) => (id === target?.id ? row : undefined) };
}
