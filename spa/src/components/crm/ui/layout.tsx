import React, { forwardRef, ReactNode, useId, useRef } from "react";
import {
  FiArrowLeft,
  FiMoreHorizontal,
  FiPlus,
  FiX,
  FiChevronRight,
} from "react-icons/fi";
import { revealFocus } from "./revealFocus";
import s from "./ui.module.css";

export function CrmRoot({ children }: { children: ReactNode }) {
  return <div className={s.root}>{children}</div>;
}

type MobileLayoutProps = {
  header: ReactNode;
  bottom?: ReactNode;
  children: ReactNode;
};
export const MobileLayout = forwardRef<HTMLDivElement, MobileLayoutProps>(
  function MobileLayout({ header, bottom, children }, ref) {
    return (
      <div className={s.screen} ref={ref}>
        <header>{header}</header>
        <div className={s.content}>{children}</div>
        {bottom && <div className={s.bottom}>{bottom}</div>}
      </div>
    );
  },
);

// A covered screen can shrink or reflow. Reveal the destination only in
// its own scroll area, without scrolling through a dialog to the page below.
export function restoreFocus(target: HTMLElement | null | undefined) {
  if (!target?.isConnected) return;
  target.focus({ preventScroll: true });
  if (document.activeElement !== target) return;

  const area = target.closest<HTMLElement>(`.${s.screen}, .${s.panel}, dialog`);
  if (!area || area.matches("dialog")) return; // Sheets manage their own focus.
  const footer = area.querySelector<HTMLElement>(`:scope > .${s.bottom}`);
  if (footer?.contains(target)) return;

  const bounds = area.getBoundingClientRect();
  // The screen owns the safe area. A tab panel already starts below it.
  const padding = area.classList.contains(s.screen) ? parseFloat(getComputedStyle(area).paddingTop) : 0;
  const top = bounds.top + (Number.isFinite(padding) ? padding : 0);
  const bottom = Math.min(bounds.bottom, footer?.getBoundingClientRect().top ?? bounds.bottom);
  revealFocus(area, target, top, bottom);
}

const icons = {
  back: FiArrowLeft,
  more: FiMoreHorizontal,
  close: FiX,
  add: FiPlus,
};
export function IconButton({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: keyof typeof icons;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const Glyph = icons[icon];
  return (
    <button
      type="button"
      className={s.icon}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Glyph aria-hidden />
    </button>
  );
}

export function Header({
  title,
  titleRef,
  onBack,
  actions,
}: {
  title: string;
  titleRef?: React.Ref<HTMLHeadingElement>;
  onBack?: () => void;
  actions?: ReactNode;
}) {
  return (
    <div className={s.header}>
      {onBack && <IconButton label="Back" icon="back" onClick={onBack} />}
      <h1
        ref={titleRef}
        tabIndex={titleRef ? -1 : undefined}
        className={onBack ? s.detail : s.title}
      >
        {title}
      </h1>
      {actions}
    </div>
  );
}

export function StepProgress({
  current,
  total,
}: {
  current: number;
  total: number;
}) {
  return (
    <div className={s.progress}>
      Step {current} of {total}
      {Array.from({ length: total }, (_, i) => (
        <span key={i} data-complete={i < current} />
      ))}
    </div>
  );
}

export type Destination = "today" | "events";
function NavIcon({ tab, active }: { tab: Destination; active: boolean }) {
  const contrast = active ? "white" : "currentColor";
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill={active ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {tab === "today" ? (
        <>
          <circle cx="12" cy="12" r={active ? 10 : 9.5} />
          <path d="m7.6 12 3 3.1 5.9-6.4" stroke={contrast} strokeWidth="2.2" />
        </>
      ) : (
        <>
          <rect x="2.6" y="4.35" width="18.8" height="17.3" rx="3.8" />
          <path d="M7.4 2v4m9.2-4v4" strokeWidth="2.25" />
          <path d="M3.4 9.45h17.2" stroke={contrast} />
          <rect
            x="6.35"
            y="12.5"
            width="3.55"
            height="3.55"
            rx="1"
            fill={contrast}
            stroke="none"
          />
        </>
      )}
    </svg>
  );
}

export function BottomNav({
  active,
  onNavigate,
  onAdd,
  addRef,
}: {
  addRef?: React.Ref<HTMLButtonElement>;
  active: Destination;
  onNavigate: (tab: Destination) => void;
  onAdd: () => void;
}) {
  function item(tab: Destination, label: string) {
    return (
      <button
        type="button"
        className={s.destination}
        aria-current={active === tab ? "page" : undefined}
        onClick={() => onNavigate(tab)}
      >
        <span>
          <NavIcon tab={tab} active={active === tab} />
          {label}
        </span>
      </button>
    );
  }
  return (
    <nav aria-label="CRM" className={s.nav}>
      {item("today", "Today")}
      <button
        type="button"
        ref={addRef}
        aria-label="Add event"
        className={s.add}
        onClick={onAdd}
      >
        <FiPlus aria-hidden />
      </button>
      {item("events", "Events")}
    </nav>
  );
}

export function Tabs<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: readonly { key: T; label: string; panel: ReactNode }[];
  value: T;
  onChange: (key: T) => void;
}) {
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <>
      <div role="tablist" aria-label={label} className={s.tabs}>
        {items.map(({ key, label }, i) => (
          <button
            type="button"
            role="tab"
            key={key}
            id={id + "-tab" + i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            aria-controls={id + "-panel" + i}
            aria-selected={key === value}
            tabIndex={key === value ? 0 : -1}
            onClick={() => onChange(key)}
            onKeyDown={(e) => {
              const n = items.length;
              const target = new Map([
                ["ArrowLeft", (i + n - 1) % n],
                ["ArrowRight", (i + 1) % n],
                ["Home", 0],
                ["End", n - 1],
              ]).get(e.key);
              if (target === undefined) return;
              e.preventDefault();
              refs.current[target]?.focus();
              onChange(items[target].key);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {items.map(({ key, panel }, i) => (
        <div
          role="tabpanel"
          key={key}
          tabIndex={0}
          id={id + "-panel" + i}
          aria-labelledby={id + "-tab" + i}
          hidden={key !== value}
          className={s.panel}
        >
          {panel}
        </div>
      ))}
    </>
  );
}

export function ChoiceCard({
  title,
  description,
  icon,
  onClick,
  disabled,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={s.choice}
      onClick={onClick}
      disabled={disabled}
    >
      {icon}
      <span>
        {title}
        {description && <small>{description}</small>}
      </span>
      <FiChevronRight aria-hidden />
    </button>
  );
}

export function Avatar({ initials }: { initials: string }) {
  return (
    <span aria-hidden className={s.avatar}>
      {initials}
    </span>
  );
}

export function ReviewSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={s.section}>
      <div>
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function ReviewRow({
  label,
  value,
  flagged,
}: {
  label: string;
  value: ReactNode;
  flagged?: boolean;
}) {
  return (
    <dl className={s.row}>
      <dt>{label}</dt>
      <dd>
        {flagged && <strong>Check · </strong>}
        {value}
      </dd>
    </dl>
  );
}

export function PersonRow({
  name,
  initials,
  detail,
  caption,
  action,
}: {
  name: ReactNode;
  initials: string;
  detail: ReactNode;
  caption?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className={s.person}>
      <Avatar initials={initials} />
      <div>
        <strong>{name}</strong>
        {detail}
        {caption && <small>{caption}</small>}
      </div>
      {action}
    </div>
  );
}
