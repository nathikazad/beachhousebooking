import { ModalVisibility } from "../ui/feedback";
import React, { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FiTrash2 } from "react-icons/fi";
import {
  BottomSheet,
  Button,
  Header,
  MobileLayout,
  StepProgress,
  TextAction,
  TextAreaField,
  TextField,
} from "../ui";
import { functionInput, scheduleLabel } from "../../../utils/lib/crm/functions";
import { CrmInputError } from "../../../utils/lib/crm/contracts";
import type { FunctionItem } from "./FunctionList";
import s from "./functions.module.css";

export type Origin = "saved" | "intake" | "review";
type Props = {
  origin: Origin;
  original?: FunctionItem;
  value: FunctionItem;
  onChange: (item: FunctionItem) => void;
  onBack: () => void;
  onSave: () => void;
  onDelete?: () => void;
  pending: boolean;
  error?: string;
  children?: ReactNode;
};

function DeleteFunctionSheet({
  item,
  onDismiss,
  onDelete,
  pending,
  error,
}: {
  item: FunctionItem;
  onDismiss: () => void;
  onDelete: () => void;
  pending: boolean;
  error?: string;
}) {
  return (
    <BottomSheet
      open
      title={`Delete ${item.name}?`}
      onDismiss={onDismiss}
      pending={pending}
      footer={
        <div className={s.confirm}>
          <Button tone="secondary" disabled={pending} onClick={onDismiss}>
            Cancel
          </Button>
          <Button tone="danger" pending={pending} onClick={onDelete}>
            Delete
          </Button>
        </div>
      }
    >
      <p>{scheduleLabel(item)}</p>
      <p>{item.venueNames?.join(", ") || "Venue pending"}</p>
      <p className={s.context}>
        This removes the function and its services. Other functions and contacts won’t change.
      </p>
      {error && (
        <p role="alert" className={s.error}>
          {error}
        </p>
      )}
    </BottomSheet>
  );
}

// Host routes intercept hardware Back. Dismiss the top layer before leaving its section.
export function dismissFunctionDialog() {
  const editor = document.querySelector("dialog[data-function-editor][open]");
  if (!editor) return false;
  const top = editor.querySelector("dialog[open]") ?? editor;
  top.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}

export function FunctionEditor({
  origin,
  original,
  value,
  onChange,
  onSave,
  onBack,
  onDelete,
  pending,
  error,
  children,
}: Props) {
  const [confirming, setConfirming] = useState(false);
  const [invalid, setInvalid] = useState<string>();
  const visible = React.useContext(ModalVisibility);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const formId = useId();
  const names = useId();
  useEffect(() => {
    const el = dialog.current!;
    const trigger = document.activeElement;

    return () => {
      el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    // A staff recheck detaches the private tree and closes native dialogs.
    // Keep the draft but require a fresh delete confirmation on return.
    if (!visible) {
      setConfirming(false);
      return;
    }
    const el = dialog.current;
    if (el?.isConnected && !el.open) {
      el.showModal();
      titleRef.current?.focus({ preventScroll: true });
    }
  }, [visible]);
  function field(key: "name" | "guest_count" | "start_time" | "end_time" | "event_date" | "notes") {
    return {
      value: value[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setInvalid(undefined);
        onChange({ ...value, [key]: e.target.value });
      },
    };
  }
  useEffect(() => {
    if (invalid) dialog.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [invalid]);
  const saveLabel =
    origin === "review"
      ? "Done"
      : original
        ? "Save changes"
        : origin === "intake"
          ? "Save function"
          : "Add function";
  return (
    <dialog
      data-function-editor=""
      className={s.editor}
      ref={dialog}
      aria-label={original ? "Edit function" : "Add function"}
      onCancel={(e) => {
        e.preventDefault();
        if (!pending && !confirming) onBack();
      }}
    >
      <MobileLayout
        header={
          <Header
            title={original ? "Edit function" : "Add function"}
            titleRef={titleRef}
            onBack={() => {
              if (!pending) onBack();
            }}
            actions={
              original &&
              onDelete && (
                <TextAction danger disabled={pending} onClick={() => setConfirming(true)}>
                  <FiTrash2 aria-hidden /> Delete
                </TextAction>
              )
            }
          />
        }
        bottom={
          <Button pending={pending && !confirming} disabled={confirming} form={formId} type="submit">
            {saveLabel}
          </Button>
        }
      >
        {origin === "intake" && <StepProgress current={2} total={4} />}
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (pending || confirming) return;
            try {
              functionInput(value);
            } catch (cause) {
              setInvalid(cause instanceof CrmInputError ? cause.path : "input");
              return;
            }
            onSave();
          }}
        >
          <fieldset className={s.fields} disabled={pending}>
            <div className={s.pair}>
              <TextField
                label="Function"
                autoComplete="off"
                list={names}
                {...field("name")}
                error={invalid === "name" ? "Enter a function name." : undefined}
              />
              <TextField
                label="Guests"
                inputMode="numeric"
                {...field("guest_count")}
                error={invalid === "guest_count" ? "Use a whole number from 0 to 2,147,483,647." : undefined}
              />
            </div>
            <datalist id={names}>
              {["Haldi", "Mehendi", "Sangeet", "Wedding", "Reception", "Engagement"].map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <div className={s.times}>
              <TextField
                label="Date"
                type="date"
                max="9999-12-31"
                {...field("event_date")}
                error={invalid === "event_date" ? "Check the date." : undefined}
              />
              <TextField
                label="Start time"
                type="time"
                {...field("start_time")}
                error={invalid === "start_time" ? "Check the time." : undefined}
              />
              <TextField
                label="End time"
                type="time"
                {...field("end_time")}
                error={invalid === "end_time" ? "Check the time." : undefined}
              />
            </div>
            <TextAreaField label="Schedule notes · Optional" rows={2} {...field("notes")} />
            {children}
          </fieldset>
        </form>
        {original && !onDelete && <p className={s.context}>Keep at least one function on this event.</p>}
        {error && !confirming && (
          <p role="alert" className={s.error}>
            {error}
          </p>
        )}
      </MobileLayout>
      {confirming && original && onDelete && (
        <DeleteFunctionSheet
          item={original}
          onDismiss={() => setConfirming(false)}
          onDelete={onDelete}
          pending={pending}
          error={error}
        />
      )}
    </dialog>
  );
}
