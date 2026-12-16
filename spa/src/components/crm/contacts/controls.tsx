import React, { ReactNode, useEffect, useId, useRef } from "react";
import { FiPhone } from "react-icons/fi";
import { mobile, type ContactDraft } from "../../../utils/lib/crm/contactDraft";
import { Header, MobileLayout, PersonRow, TextField } from "../ui";
import s from "./contacts.module.css";

export function ContactFields({
  value,
  onChange,
  phoneRef,
  showErrors = false,
  form,
}: {
  value: ContactDraft;
  onChange: (person: ContactDraft) => void;
  phoneRef?: React.Ref<HTMLInputElement>;
  showErrors?: boolean;
  form?: string;
}) {
  const list = useId();
  function field(name: "full_name" | "phone" | "relationship" | "responsibilities") {
    return {
      form,
      name,
      autoComplete: "off",
      value: value[name] ?? "",
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [name]: e.target.value }),
    };
  }
  return (
    <>
      <TextField
        label="Full name"
        required
        placeholder="Enter a name"
        {...field("full_name")}
        error={showErrors && !value.full_name.trim() ? "Enter a name." : undefined}
      />
      <TextField
        ref={phoneRef}
        label="Mobile number"
        required
        type="tel"
        placeholder="10 digits or + country code"
        {...field("phone")}
        error={
          (showErrors || value.phone) && !mobile(value.phone)
            ? "Enter an Indian mobile or include the international country code."
            : undefined
        }
      />
      <TextField
        label="Relationship or role"
        list={list}
        placeholder="Choose or enter if known"
        {...field("relationship")}
      />
      <datalist id={list}>
        {["Bride", "Groom", "Parent", "Sibling", "Wedding planner", "Friend"].map((role) => (
          <option key={role}>{role}</option>
        ))}
      </datalist>
      <TextField label="What are they handling?" placeholder="Optional" {...field("responsibilities")} />
    </>
  );
}

export function ContactList({
  contacts,
  action,
  call = false,
}: {
  contacts: ContactDraft[];
  action?: (person: ContactDraft) => ReactNode;
  call?: boolean;
}) {
  return (
    <div className={s.list}>
      {contacts.map((person) => {
        const { key, full_name, phone, is_primary, relationship, responsibilities } = person;
        const number = mobile(phone);
        return (
          <div key={key} className={s.row}>
            <PersonRow
              name={
                <>
                  {full_name}
                  {is_primary && <span className={s.badge}>Primary</span>}
                </>
              }
              initials={full_name
                .trim()
                .split(/\s+/)
                .slice(0, 2)
                .map((w) => Array.from(w)[0])
                .join("")
                .toUpperCase()}
              detail={
                <span>
                  {[
                    relationship,
                    number
                      ? (number.startsWith("+91") ? "+91 " : "") + "••••• ••" + number.slice(-3)
                      : "Check mobile",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              }
              caption={responsibilities}
              action={
                <span className={s.actions}>
                  {call && number && (
                    <a className={s.call} aria-label={"Call " + full_name} href={"tel:" + number}>
                      <FiPhone aria-hidden />
                    </a>
                  )}
                  {action?.(person)}
                </span>
              }
            />
          </div>
        );
      })}
    </div>
  );
}

// The caller may itself be inside an intake form. Keep the modal inputs
// separate so Enter never advances the underlying step.
export function ContactScreen({
  title,
  onBack,
  bottom,
  children,
}: {
  title: string;
  onBack?: () => void;
  bottom?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    heading.current?.focus();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      data-contact-screen=""
      className={s.screen}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onBack?.();
      }}
    >
      <MobileLayout header={<Header titleRef={heading} title={title} onBack={onBack} />} bottom={bottom}>
        {children}
      </MobileLayout>
    </dialog>
  );
}

// Route owners already intercept browser Back. Let the innermost contact
// dialog handle it exactly like Escape, including its pending-write guard.
export function dismissContactScreen() {
  const open = document.querySelectorAll(
    "dialog[data-contact-screen][open], dialog[data-contact-screen] dialog[open]",
  );
  const dialog = open[open.length - 1];
  if (!dialog) return false;
  dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  return true;
}
