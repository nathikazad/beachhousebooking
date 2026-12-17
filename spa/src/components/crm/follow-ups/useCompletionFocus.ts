import { useContext, useEffect, useRef, useState } from "react";
import { ModalVisibility } from "../ui/feedback";
import { restoreFocus } from "../ui/layout";
import type { SavedFollowUp } from "./Editor";

// The modal normally restores its opener. Completion removes that button,
// and event details briefly disable the remaining rows during the refresh.
export function useCompletionFocus(rows: { id: string }[], disabled = false) {
  const visible = useContext(ModalVisibility);
  const [position, setPosition] = useState<number>();
  const row = useRef<HTMLButtonElement>(null);
  const fallback = useRef<HTMLParagraphElement>(null);
  const target = position === undefined ? undefined : rows[Math.min(position, rows.length - 1)];

  useEffect(() => {
    if (position === undefined || disabled || !visible) return;
    setPosition(undefined);
    if (document.activeElement === document.body) restoreFocus(row.current ?? fallback.current);
  }, [position, disabled, visible]);

  function afterSave({ command }: SavedFollowUp) {
    if (command.operation !== "complete") return;
    const index = rows.findIndex((item) => item.id === command.work_id);
    setPosition(Math.max(index, 0));
  }

  return { afterSave, fallback, rowRef: (id: string) => id === target?.id ? row : undefined };
}
