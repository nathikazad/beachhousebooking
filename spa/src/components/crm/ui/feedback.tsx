import React, {
  ComponentPropsWithoutRef,
  forwardRef,
  ReactNode,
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

export function BottomSheet({
  open,
  title,
  headerAction,
  onDismiss,
  pending,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  headerAction?: ReactNode;
  onDismiss: () => void;
  pending?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    const trigger = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => {
    // The initiating button can become disabled during a save.
    if (open && pending) titleRef.current?.focus({ preventScroll: true });
  }, [open, pending]);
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
        <header data-action={headerAction ? "" : undefined}>
          <h2 ref={titleRef} tabIndex={-1} id={heading}>
            {title}
          </h2>
          <IconButton
            icon="close"
            label="Close"
            disabled={pending}
            onClick={onDismiss}
          />
          {headerAction}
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
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className={s.toast} role="status" aria-atomic="true">
      {message && (
        <>
          <FiCheckCircle aria-hidden />
          <span>{message}</span>
          {action && (
            <button type="button" onClick={action.onClick}>
              {action.label}
            </button>
          )}
        </>
      )}
    </div>
  );
}
