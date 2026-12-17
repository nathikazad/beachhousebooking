import { ViewOriginals } from "../photos/DraftOriginals";
import { contactLabels } from "../../../utils/lib/crm/labels";
import React, { ReactNode, useRef } from "react";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { FiPhone } from "react-icons/fi";
import { mobile, type ContactDraft } from "../../../utils/lib/crm/contactDraft";
import { Header, MobileLayout, PersonRow, TextField } from "../ui";
import { Modal } from "../ui/feedback";
import { Dropdown } from "../ui/Dropdown";
import s from "./contacts.module.css";

const roles = ["Bride", "Groom", "Parent", "Sibling", "Wedding planner", "Friend", "Other"] as const;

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
  const preset = roles.find((role) => role === value.relationship);
  const custom = value.customRole || (!!value.relationship && (!preset || preset === "Other"));
  function field(name: "full_name" | "phone") {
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
      <Dropdown
        label="Relationship or role"
        placeholder="Choose a role (optional)"
        options={roles}
        value={custom ? "Other" : preset ?? null}
        clearLabel="Clear role"
        onClear={() => onChange({ ...value, customRole: false, relationship: "" })}
        onChange={(role) => {
          onChange({ ...value, customRole: role === "Other", relationship: role === "Other" ? "" : role });
        }}
      />
      {custom && (
        <TextField
          label="Other role"
          required
          form={form}
          name="relationship"
          autoComplete="off"
          value={value.relationship}
          hint={!value.relationship.trim() ? "Enter a role or clear the selection." : undefined}
          error={showErrors && !value.relationship.trim() ? "Enter a role." : undefined}
          onChange={(e) => onChange({ ...value, customRole: true, relationship: e.target.value })}
        />
      )}
    </>
  );
}

export type ContactHistory = (
  event: EventRecord,
  checking: boolean,
) => {
  heading: ReactNode;
  row: (
    id: string,
    name: string,
    detail: string,
  ) => { shared: boolean; caption: ReactNode; button: ReactNode } | undefined;
};

export function ContactList({
  contacts,
  action,
  history,
  call = false,
}: {
  contacts: ContactDraft[];
  action?: (person: ContactDraft, label: string) => ReactNode;
  history?: ReturnType<ContactHistory>["row"];
  call?: boolean;
}) {
  const label = contactLabels(contacts, "row");
  return (
    <div className={s.list}>
      {contacts.map((person, index) => {
        const { key, full_name, phone, is_primary, relationship } = person;
        const display = full_name.trim() ? label(key) : "Contact " + (index + 1) + " · Name required";
        const number = mobile(phone);
        const detail = [
          relationship,
          number ? (number.startsWith("+91") ? "+91 " : "") + "••••• ••" + number.slice(-3) : "Check mobile",
        ]
          .filter(Boolean)
          .join(" · ");
        const summary = history?.(key, label(key), detail);
        return (
          <div key={key} className={s.row} data-history={!!summary}>
            <PersonRow
              name={
                <>
                  {display}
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
                  {detail}
                  {summary?.shared && <span className={s.shared}>Shared number</span>}
                </span>
              }
              caption={summary?.caption}
              action={
                <span className={s.actions}>
                  {call && number && (
                    <a className={s.call} aria-label={"Call " + label(key)} href={"tel:" + number}>
                      <FiPhone aria-hidden />
                    </a>
                  )}
                  {action?.(person, display)}
                </span>
              }
            />
            {summary?.button}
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
  const heading = useRef<HTMLHeadingElement>(null);
  return (
    <ContactDialog title={title} heading={heading} onBack={onBack}>
      <MobileLayout header={<Header titleRef={heading} title={title} onBack={onBack} />} bottom={bottom}>
        <ViewOriginals />
        {children}
      </MobileLayout>
    </ContactDialog>
  );
}

export function ContactDialog({
  title,
  heading,
  onBack,
  className = "",
  children,
}: {
  title: string;
  heading: React.RefObject<HTMLHeadingElement>;
  onBack?: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Modal
      data-contact-screen=""
      className={s.screen + " " + className}
      initialFocus={heading}
      aria-label={title}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onBack?.();
      }}
    >
      {children}
    </Modal>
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
