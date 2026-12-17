import { ViewOriginals } from "../photos/DraftOriginals";
import { FunctionChoices } from "./FunctionChoices";
import { StayEditor } from "../stays/StayEditor";
import { Modal, ModalVisibility } from "../ui/feedback";
import { restoreFocus } from "../ui/layout";
import React, { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FiTrash2 } from "react-icons/fi";
import {
  BottomSheet,
  Button,
  Header,
  MobileLayout,
  TextAction,
  Toast,
  DateTimeRow,
  TextAreaField,
  TextField,
} from "../ui";
import { functionInput, scheduleLabel } from "../../../utils/lib/crm/functions";
import { CrmInputError } from "../../../utils/lib/crm/contracts";
import type { FunctionItem } from "./FunctionList";
import type { useFinalRemoval } from "./useFinalRemoval";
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
  removal?: Pick<ReturnType<typeof useFinalRemoval>, "step" | "cancel" | "clear"> & { proof: string | null };
  scheduleLocked?: boolean;
  blocked?: string;
  pending: boolean;
  error?: string;
  recovery?: { label: string; onClick: () => void };
  progress?: ReactNode;
  children?: ReactNode;
};

function DeleteFunctionSheet({
  item,
  onDismiss,
  onDelete,
  removal,
  pending,
  error,
}: {
  item: FunctionItem;
  onDismiss: () => void;
  onDelete: () => void;
  removal?: Props["removal"];
  pending: boolean;
  error?: string;
}) {
  const waiting = removal?.step === "waiting";
  const undo = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (waiting) undo.current?.focus({ preventScroll: true });
  }, [waiting]);
  return (
    <BottomSheet
      open
      title={`Delete ${item.name}?`}
      onDismiss={onDismiss}
      pending={pending && !waiting}
      footer={
        waiting ? (
          <Toast pending message={error ?? null} action={{ ref: undo, label: "Undo", onClick: onDismiss }} />
        ) : (
          <div className={s.confirm}>
            <Button tone="secondary" disabled={pending} onClick={onDismiss}>
              Cancel
            </Button>
            <Button tone="danger" pending={pending} disabled={removal?.proof === null} onClick={onDelete}>
              Delete
            </Button>
          </div>
        )
      }
    >
      <p>{scheduleLabel(item)}</p>
      <p>{item.choices.venues.join(", ") || "Venue pending"}</p>
      <p className={s.context}>
        This removes the function and its services. Other functions and contacts won’t change.
      </p>
      {removal &&
        (removal.proof === null ? (
          <p role="alert">Check the latest Booking details before deleting this function.</p>
        ) : (
          <p>
            All other functions have holds or bookings. Deleting this one will convert the inquiry and close
            open follow-ups and visits. You’ll have five seconds to undo before anything changes.
          </p>
        ))}
      {waiting && <p>Undo or close this sheet to keep the function.</p>}
      {error && !waiting && (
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
  removal,
  scheduleLocked,
  blocked,
  pending,
  error,
  recovery,
  progress,
  children,
}: Props) {
  const [deleteRequested, setDeleteRequested] = useState<{ proof?: string | null }>();
  const canDelete = !!original && !!onDelete && !recovery && !blocked;
  const disableSchedule = scheduleLocked || !!blocked;
  const confirming = !!deleteRequested && canDelete && deleteRequested.proof === removal?.proof;
  useEffect(() => {
    if (!canDelete || deleteRequested?.proof !== removal?.proof || (removal?.step && !pending))
      setDeleteRequested(undefined);
  }, [canDelete, deleteRequested, removal?.proof, removal?.step, pending]);
  const [invalid, setInvalid] = useState<string>();
  const visible = React.useContext(ModalVisibility);
  const form = useRef<HTMLFormElement>(null);
  const choices = useRef<HTMLFieldSetElement>(null);
  const stayAnswerName = useId();
  const focusStayAnswer = useRef(false);
  const ignoreSaveTapUntil = useRef(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const saveAlert = useRef<HTMLDivElement>(null);
  const formId = useId();
  const names = useId();
  useEffect(() => {
    if (!visible) setDeleteRequested(undefined);
  }, [visible]);
  useEffect(() => {
    if (!visible || !focusStayAnswer.current) return;
    focusStayAnswer.current = false;
    restoreFocus(choices.current?.querySelector<HTMLInputElement>(`input[name="${stayAnswerName}"]:checked`));
  }, [visible, stayAnswerName, value.choices.stay_requested]);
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
    if (invalid) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [invalid]);
  useEffect(() => {
    if (!visible || pending || confirming || !error) return;
    saveAlert.current?.focus({ preventScroll: true });
    saveAlert.current?.scrollIntoView?.({ block: "center" });
  }, [visible, pending, confirming, error]);
  const saveLabel =
    origin === "review"
      ? "Done"
      : original
        ? "Save changes"
        : origin === "intake"
          ? "Save function"
          : "Add function";
  return (
    <Modal
      data-function-editor=""
      className={s.editor}
      initialFocus={titleRef}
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
                <TextAction
                  danger
                  disabled={pending || !canDelete}
                  onClick={() => {
                    removal?.clear();
                    setDeleteRequested({ proof: removal?.proof });
                  }}
                >
                  <FiTrash2 aria-hidden /> Delete
                </TextAction>
              )
            }
          />
        }
        bottom={
          <Button
            pending={pending && !confirming}
            disabled={confirming || !!recovery || !!blocked}
            form={formId}
            type="submit"
            onClick={(event) => {
              // Done uncovers Save in the same spot. Keyboard clicks have zero detail.
              if (event.detail > 0 && Date.now() < ignoreSaveTapUntil.current) event.preventDefault();
            }}
          >
            {saveLabel}
          </Button>
        }
      >
        <ViewOriginals />
        {progress}
        {blocked && !pending && (
          <p role="status" className={s.context}>
            {blocked}
          </p>
        )}
        {scheduleLocked && (
          <p className={s.context}>
            This function is linked to Booking. You can’t delete it or change its name, date, times or venues.
          </p>
        )}
        <form
          ref={form}
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (pending || confirming || recovery || blocked) return;
            try {
              functionInput(value);
            } catch (cause) {
              setInvalid(cause instanceof CrmInputError ? cause.path : "input");
              return;
            }
            onSave();
          }}
        >
          <fieldset className={s.fields} disabled={pending || !!recovery}>
            <div className={s.pair}>
              <TextField
                label="Function"
                disabled={disableSchedule}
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
            <DateTimeRow>
              <TextField
                label="Date"
                disabled={disableSchedule}
                type="date"
                max="9999-12-31"
                {...field("event_date")}
                error={invalid === "event_date" ? "Check the date." : undefined}
              />
              <DateTimeRow>
                <TextField
                  label="Start time (IST)"
                  disabled={disableSchedule}
                  type="time"
                  {...field("start_time")}
                  error={invalid === "start_time" ? "Check the time." : undefined}
                />
                <TextField
                  label="End time (IST)"
                  disabled={disableSchedule}
                  type="time"
                  {...field("end_time")}
                  error={invalid === "end_time" ? "Check the time." : undefined}
                />
              </DateTimeRow>
            </DateTimeRow>
            <TextAreaField label="Schedule notes · Optional" rows={2} {...field("notes")} />
          </fieldset>
        </form>
        <fieldset ref={choices} className={s.fields} disabled={pending || !!recovery}>
          <FunctionChoices
            value={value.choices}
            venuesLocked={disableSchedule}
            stayAnswerName={stayAnswerName}
            onChange={(choices) => onChange({ ...value, choices })}
          >
            <StayEditor
              name={value.name}
              eventDate={value.event_date}
              answer={value.choices.stay_requested}
              stays={value.stays ?? []}
              onDone={({ answer, stays }) => {
                ignoreSaveTapUntil.current = Date.now() + 400;
                focusStayAnswer.current = answer !== "yes";
                onChange({
                  ...value,
                  stays,
                  choices: { ...value.choices, stay_requested: answer },
                });
              }}
            />
          </FunctionChoices>
          {children}
        </fieldset>
        {original && !onDelete && !scheduleLocked && (
          <p className={s.context}>Keep at least one function on this event.</p>
        )}
        {error && !confirming && (
          <div ref={saveAlert} tabIndex={-1} role="alert" className={s.error}>
            {error}
            {recovery && (
              <TextAction disabled={pending} onClick={recovery.onClick}>
                {recovery.label}
              </TextAction>
            )}
          </div>
        )}
      </MobileLayout>
      {confirming && original && onDelete && (
        <DeleteFunctionSheet
          item={original}
          onDismiss={() => {
            removal?.cancel();
            setDeleteRequested(undefined);
          }}
          removal={removal}
          onDelete={onDelete}
          pending={pending}
          error={error}
        />
      )}
    </Modal>
  );
}
