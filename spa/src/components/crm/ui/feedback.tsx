import React, {
  ComponentPropsWithoutRef,
  createContext,
  forwardRef,
  ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { FiCheckCircle, FiClock } from "react-icons/fi";
import { IconButton, restoreFocus } from "./layout";
import { watchSheetFocus } from "./sheetFocus";
import s from "./ui.module.css";

type ButtonProps = ComponentPropsWithoutRef<"button"> & {
  pending?: boolean;
  tone?: "primary" | "secondary" | "danger";
};
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      type = "button",
      pending,
      disabled,
      tone = "primary",
      children,
      className = "",
      ...props
    },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        {...props}
        disabled={disabled || pending}
        aria-busy={pending}
        className={s.button + " " + className}
        data-tone={tone}
      >
        {pending && <span aria-hidden className={s.spinner} />}
        {children}
      </button>
    );
  },
);

export const TextAction = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<"button"> & { danger?: boolean }
>(function TextAction(
  { type = "button", danger, className = "", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      {...props}
      data-danger={danger}
      className={s.action + " " + className}
    />
  );
});

export const ModalVisibility = createContext(true);

// Modal restores the element focused at mount. Focus the trigger before opening if a tap may leave it unfocused.
export function Modal({
  initialFocus,
  children,
  ...props
}: Omit<ComponentPropsWithoutRef<"dialog">, "open" | "onFocus"> & {
  initialFocus?: React.RefObject<HTMLElement>;
}) {
  const visible = useContext(ModalVisibility);
  const dialog = useRef<HTMLDialogElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = dialog.current!;
    // Keep the original trigger across rechecks, never a control on the access screen.
    const trigger = el.isConnected ? document.activeElement : null;
    return () => {
      el.close();
      if (trigger instanceof HTMLElement) restoreFocus(trigger);
    };
  }, []);
  useEffect(() => {
    const el = dialog.current!;
    if (!visible || !el.isConnected) {
      if (el.open) el.close();
      setShown(false);
      return;
    }
    if (!el.open) {
      // Native autofocus can change lastFocus during showModal.
      const target = lastFocus.current;
      el.showModal();
      const focus = target?.isConnected && !target.matches(":disabled") ? target : initialFocus?.current;
      focus?.focus({ preventScroll: true });
    }
    setShown(true);
  }, [visible, initialFocus]);
  return (
    <dialog
      {...props}
      ref={dialog}
      onFocus={(e) => {
        if (e.target.closest("dialog") === e.currentTarget) lastFocus.current = e.target;
      }}
    >
      {/* Effects run child-first. Open each parent before its nested native dialogs. */}
      <ModalVisibility.Provider value={visible && shown}>{children}</ModalVisibility.Provider>
    </dialog>
  );
}

export function BottomSheet({
  open,
  title,
  headerAction,
  cancelLabel,
  onDismiss,
  pending,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  headerAction?: ReactNode;
  cancelLabel?: string;
  onDismiss: () => void;
  pending?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const visible = useContext(ModalVisibility);
  const heading = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const sheet = titleRef.current?.closest("dialog");
    if (open && visible && sheet) return watchSheetFocus(sheet);
  }, [open, visible]);
  useEffect(() => {
    // The initiating button can become disabled during a save.
    if (open && visible && pending && titleRef.current?.isConnected)
      titleRef.current.focus({ preventScroll: true });
  }, [open, pending, visible]);
  if (!open) return null;
  return (
    <Modal
      className={s.sheet}
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending) onDismiss();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !pending) onDismiss();
      }}
    >
      <div>
        <header data-action={headerAction ? "" : undefined} data-cancel={cancelLabel ? "" : undefined}>
          {cancelLabel && <TextAction disabled={pending} onClick={onDismiss}>{cancelLabel}</TextAction>}
          <h2 ref={titleRef} tabIndex={-1} id={heading}>
            {title}
          </h2>
          {!cancelLabel && (
            <IconButton icon="close" label="Close" disabled={pending} onClick={onDismiss} />
          )}
          {headerAction}
        </header>
        {children}
        {footer}
      </div>
    </Modal>
  );
}

export function Toast({
  icon,
  message,
  action,
  pending,
}: {
  icon?: ReactNode;
  message: string | null;
  action?: { label: string; onClick: () => void; ref?: React.Ref<HTMLButtonElement> };
  pending?: boolean;
}) {
  return (
    <div className={s.toast} role="status" aria-atomic="true">
      {message && (
        <>
          {pending ? <FiClock aria-hidden /> : icon ?? <FiCheckCircle aria-hidden />}
          <span>{message}</span>
          {action && (
            <button ref={action.ref} type="button" onClick={action.onClick}>
              {action.label}
            </button>
          )}
        </>
      )}
    </div>
  );
}
