import React, {
  ComponentPropsWithoutRef,
  createContext,
  forwardRef,
  ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
} from "react";
import { FiCheckCircle } from "react-icons/fi";
import { IconButton } from "./layout";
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

export function BottomSheet({
  open,
  title,
  onDismiss,
  pending,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  onDismiss: () => void;
  pending?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const visible = useContext(ModalVisibility);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    // Keep the original trigger across rechecks, never a control on the access screen.
    const trigger = el.isConnected ? document.activeElement : null;
    return () => {
      el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => {
    const el = dialog.current;
    if (!open || !visible || !el?.isConnected) return;
    if (!el.open) el.showModal();
    // The initiating button can become disabled during a save.
    if (pending) titleRef.current?.focus({ preventScroll: true });
  }, [open, pending, visible]);
  if (!open) return null;
  return (
    <dialog
      className={s.sheet}
      ref={dialog}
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
        <header>
          <h2 ref={titleRef} tabIndex={-1} id={heading}>
            {title}
          </h2>
          <IconButton
            icon="close"
            label="Close"
            disabled={pending}
            onClick={onDismiss}
          />
        </header>
        {children}
        {footer}
      </div>
    </dialog>
  );
}

export function Toast({
  message,
  action,
}: {
  message: string | null;
  action?: { label: string; onClick: () => void; ref?: React.Ref<HTMLButtonElement> };
}) {
  return (
    <div className={s.toast} role="status" aria-atomic="true">
      {message && (
        <>
          <FiCheckCircle aria-hidden />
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
