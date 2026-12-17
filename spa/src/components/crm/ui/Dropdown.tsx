import React, { useId, useLayoutEffect, useRef, useState } from "react";
import { FiCheck, FiChevronDown } from "react-icons/fi";
import { ModalVisibility } from "./feedback";
import { restoreFocus } from "./layout";
import ui from "./ui.module.css";
import s from "./dropdown.module.css";

// Keep the list in its native dialog and align it to the visible part of
// the screen, including when a phone keyboard resizes the visual viewport.
function place(trigger: HTMLButtonElement, menu: HTMLDivElement) {
  const box = trigger.getBoundingClientRect();
  const area = trigger.closest(`.${ui.screen}, .${ui.panel}, dialog`);
  const bounds = area?.getBoundingClientRect();
  const footer = area?.querySelector(`:scope > .${ui.bottom}`);
  const viewport = window.visualViewport;
  const start = viewport?.offsetTop ?? 0;
  const top = Math.max(start, bounds?.top ?? 0) + 6;
  const bottom =
    Math.min(
      start + (viewport?.height ?? window.innerHeight),
      bounds?.bottom ?? Infinity,
      footer?.getBoundingClientRect().top ?? Infinity,
    ) - 6;
  const left = viewport?.offsetLeft ?? 0;
  const available = viewport?.width ?? window.innerWidth;
  const width = Math.min(box.width, available);
  menu.style.width = width + "px";
  menu.style.left = Math.max(left, Math.min(box.left, left + available - width)) + "px";
  const below = bottom - box.bottom - 5;
  const above = box.top - top - 5;
  const flip = below < menu.scrollHeight + 2 && above > below;
  const height = Math.min(bottom - top, Math.max(58, flip ? above : below));
  menu.style.maxHeight = Math.max(0, height) + "px";
  menu.style.top =
    Math.max(
      top,
      Math.min(bottom - menu.offsetHeight, flip ? box.top - menu.offsetHeight - 5 : box.bottom + 5),
    ) + "px";
}

function revealActive(list: HTMLDivElement) {
  const item = list.querySelector<HTMLElement>('[data-active="true"]');
  if (!item) return;
  if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop;
  else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight)
    list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight;
}

// Focus stays on the combobox while its options are open. Let the route's
// existing Back handler toggle it before unwinding the surrounding editor.
export function dismissDropdown() {
  const button = document.activeElement;
  if (!(button instanceof HTMLButtonElement) || !button.matches('[data-dropdown][aria-expanded="true"]'))
    return false;
  button.click();
  return true;
}

export function Dropdown<T extends string>({
  label,
  placeholder,
  options,
  value,
  display,
  required,
  onChange,
  onClear,
  clearLabel,
  hint,
  triggerRef,
}: {
  label: string;
  placeholder: string;
  options: readonly T[];
  value: T | null;
  display?: string;
  required?: boolean;
  onChange: (value: T) => void;
  onClear?: () => void;
  clearLabel?: string;
  hint?: string;
  triggerRef?: React.RefObject<HTMLButtonElement>;
}) {
  const id = useId();
  const local = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? local;
  const menu = useRef<HTMLDivElement>(null);
  const visible = React.useContext(ModalVisibility);
  const [active, setActive] = useState<number | null>(null);
  const open = active !== null;
  const clear = onClear && value && clearLabel;
  const last = options.length - (clear ? 0 : 1);
  const selected = value ? options.indexOf(value) : 0;

  useLayoutEffect(() => {
    const button = trigger.current;
    const list = menu.current;
    if (!open || !list || !button) return;
    const position = (event?: Event) => {
      if (event?.target === list) return;
      const height = list.clientHeight;
      place(button, list);
      if (height !== list.clientHeight) revealActive(list);
    };
    const outside = (event: PointerEvent) => {
      if (!button.parentElement?.contains(event.target as Node)) setActive(null);
    };
    position();
    // Reopening a sheet can temporarily translate the anchor during entry.
    const dialog = button.closest("dialog");
    dialog?.addEventListener("animationend", position);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      dialog?.removeEventListener("animationend", position);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [open, trigger]);

  useLayoutEffect(() => {
    if (menu.current && active !== null) revealActive(menu.current);
  }, [active]);

  // Detaching the private tree can drop focus without firing blur. Once the
  // form returns, an open picker must own Back and Escape again.
  React.useEffect(() => {
    if (!visible || !trigger.current || !menu.current) return;
    restoreFocus(trigger.current);
    place(trigger.current, menu.current);
    revealActive(menu.current);
  }, [visible, trigger]);

  function choose(index: number) {
    if (index === options.length) onClear?.();
    else if (options[index] !== value) onChange(options[index]);
    setActive(null);
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div>
      <button
        type="button"
        ref={trigger}
        className={ui.field + " " + s.trigger}
        data-dropdown=""
        role="combobox"
        aria-describedby={hint ? id + "-hint" : undefined}
        aria-label={label}
        aria-expanded={open}
        aria-required={required}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? id + "-" + active : undefined}
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true });
          setActive(open ? null : selected);
        }}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          switch (e.key) {
            case "ArrowDown":
              setActive(active === null ? selected : Math.min(last, active + 1));
              break;
            case "ArrowUp":
              setActive(active === null ? (value ? selected : last) : Math.max(0, active - 1));
              break;
            case "Home":
              setActive(0);
              break;
            case "End":
              setActive(last);
              break;
            case "Escape":
              if (!open) return;
              setActive(null);
              break;
            case "Enter":
            case " ":
              if (active === null) setActive(selected);
              else choose(active);
              break;
            default:
              return;
          }
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <span>{label}</span>
        <span data-empty={!value}>
          {display || value || placeholder}
          <FiChevronDown aria-hidden />
        </span>
      </button>
      {hint && (
        <p id={id + "-hint"} className={ui.hint}>
          {hint}
        </p>
      )}
      {open && (
        <div
          id={id}
          role="listbox"
          aria-label={label}
          className={s.menu}
          ref={menu}
          onMouseDown={(e) => e.preventDefault()}
        >
          {[...options, ...(clear ? [clear] : [])].map((option, index) => (
            <div
              key={option}
              id={id + "-" + index}
              role="option"
              aria-selected={option === value}
              data-active={index === active}
              onClick={() => choose(index)}
            >
              {option}
              {option === value && <FiCheck size={18} aria-hidden />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
