import React, {
  ComponentPropsWithoutRef,
  forwardRef,
  ReactNode,
  useId,
  useRef,
} from "react";
import { TextAction } from "./feedback";
import s from "./ui.module.css";

type FieldProps = {
  label: string;
  id?: string;
  hint?: string;
  error?: string;
  flagged?: boolean;
  leading?: ReactNode;
};
function Field({
  label,
  id,
  hint,
  error,
  flagged,
  leading,
  children,
}: { children: ReactNode } & FieldProps) {
  return (
    <div>
      <label
        htmlFor={id}
        className={s.field}
        data-flagged={flagged}
        data-invalid={!!error}
      >
        <span>
          {label}
          {flagged && " · Check"}
        </span>
        <span>
          {leading}
          {children}
        </span>
      </label>
      {(error || hint) && (
        <p className={s.hint} data-error={!!error} id={id + "-message"}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

function useField<P extends FieldProps & React.AriaAttributes>({
  label,
  id,
  hint,
  error,
  flagged,
  leading,
  "aria-invalid": invalid,
  "aria-describedby": describedBy,
  ...rest
}: P) {
  const uid = useId();
  const inputId = id ?? uid;
  return {
    box: { id: inputId, label, hint, error, flagged, leading },
    input: {
      ...rest,
      id: inputId,
      "aria-invalid": error ? true : invalid,
      "aria-describedby":
        error || hint
          ? [describedBy, inputId + "-message"].filter(Boolean).join(" ")
          : describedBy,
    },
  };
}

export function DateTimeRow({ children }: { children: ReactNode }) {
  return <div className={s.dateTimeRow}>{children}</div>;
}

export const TextField = forwardRef<
  HTMLInputElement,
  FieldProps & Omit<ComponentPropsWithoutRef<"input">, "children">
>(function TextField(props, ref) {
  const { box, input } = useField(props);
  return (
    <Field {...box}>
      <input ref={ref} {...input} />
    </Field>
  );
});
export const TextAreaField = forwardRef<
  HTMLTextAreaElement,
  FieldProps & ComponentPropsWithoutRef<"textarea">
>(function TextAreaField(props, ref) {
  const { box, input } = useField(props);
  return (
    <Field {...box}>
      <textarea ref={ref} {...input} />
    </Field>
  );
});
export const SelectField = forwardRef<
  HTMLSelectElement,
  FieldProps & ComponentPropsWithoutRef<"select">
>(function SelectField(props, ref) {
  const { box, input } = useField(props);
  return (
    <Field {...box}>
      <select ref={ref} {...input} />
    </Field>
  );
});

export function FormHint({ children }: { children: ReactNode }) {
  return <p className={s.guidance}>{children}</p>;
}

export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  onClear,
  disabled,
  inline,
  name,
  selectedRef,
}: {
  label: string;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  value: T | null;
  onChange: (value: T) => void;
  onClear?: () => void;
  disabled?: boolean;
  inline?: boolean;
  name?: string;
  selectedRef?: React.RefObject<HTMLInputElement>;
}) {
  const id = useId();
  const fallback = useRef<HTMLInputElement>(null);
  const selected = selectedRef ?? fallback;
  const control = (
    <fieldset
      disabled={disabled}
      className={s.segment}
      data-inline={inline}
      data-clearable={!!onClear}
    >
      <legend>{label}</legend>
      <div>
        {options.map((option) => (
          <label key={option.value}>
            <input
              ref={option.value === value ? selected : undefined}
              type="radio"
              name={name ?? id}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
              disabled={option.disabled}
            />
            <span>{option.label}</span>
          </label>
        ))}
        {onClear && value !== null && (
          <TextAction
            aria-label={`Clear ${label} answer`}
            onClick={() => {
              selected.current?.focus({ preventScroll: true });
              onClear();
            }}
          >
            Clear
          </TextAction>
        )}
      </div>
    </fieldset>
  );
  return inline ? <div className={s.serviceRow}>{control}</div> : control;
}

export function CheckboxTile({
  label,
  ...props
}: { label: string } & Omit<
  ComponentPropsWithoutRef<"input">,
  "type" | "children"
>) {
  return (
    <label className={s.tile}>
      <input type="checkbox" {...props} />
      {label}
    </label>
  );
}
