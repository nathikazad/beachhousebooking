import React, { ReactNode, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { FiCheck, FiClock, FiFilter, FiMapPin, FiSlash, FiUser, FiX } from "react-icons/fi";
import {
  dailyStages,
  type EventFilters,
  type FilterEvent,
  filterEvents,
  noFilters,
  selectionCount,
} from "../../../utils/lib/crm/eventFilters";
import { dateStatuses } from "../../../utils/lib/crm/functionDate";
import { repLabels, stageLabel } from "../../../utils/lib/crm/labels";
import type { TimelineEvent } from "../../../utils/lib/crm/timeline";
import { Portrait } from "./EventIndicators";
import { useFocusFallback } from "../ui/useFocusFallback";
import { BottomSheet, Button, TextAction, rememberRoute, useDirectSheetBack } from "../ui";
import s from "./filters.module.css";

type Option<T extends string> = { value: T; label: string; icon?: ReactNode; unavailable?: boolean };
const unavailableAssociate = "Unavailable associate";

const stages = ([...dailyStages, "lost"] as const).map((value) => ({
  value,
  label: value === "new_inquiry" ? "New inquiry" : stageLabel(value),
  icon: value === "lost" ? <FiSlash aria-hidden /> : undefined,
}));
const visits: Option<EventFilters["visit"][number]>[] = [
  { value: "not_visited", label: "Not visited" },
  { value: "scheduled", label: "Scheduled", icon: <FiClock aria-hidden /> },
  { value: "visited", label: "Visited", icon: <FiMapPin aria-hidden /> },
];

// Search must not hide choices. Include former owners of lost inquiries.
export function staffOptions(
  events: readonly Pick<TimelineEvent, "owner_staff_id" | "owner" | "ownerPhotoUrl">[],
) {
  const owners = new Map(events.map((event) => [event.owner_staff_id, event]));
  const team = Array.from(owners, ([id, event]) => ({ id, ...event.owner, url: event.ownerPhotoUrl }));
  const name = repLabels(team);
  return team
    .map(({ id, url }) => {
      const label = name(id);
      return { value: id, label, icon: <Portrait name={label} url={url} /> };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function FilterButton({
  filters,
  onOpen,
  trigger,
}: {
  filters: EventFilters;
  onOpen: () => void;
  trigger?: React.Ref<HTMLButtonElement>;
}) {
  const count = selectionCount(filters);
  return (
    <button
      type="button"
      ref={trigger}
      className={s.trigger}
      aria-label={count ? "Filters, " + count + " selected" : "Filters"}
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <span>
        <FiFilter aria-hidden fill={count ? "currentColor" : "none"} />
        {count > 0 && <span>{count}</span>}
      </span>
    </button>
  );
}

function FilterGroup<T extends string>({
  label,
  options,
  selected,
  onChange,
  selectAllLabel,
  portraits,
  emptyMessage,
}: {
  label: string;
  options: readonly Option<T>[];
  selected: readonly T[];
  onChange: (values: T[]) => void;
  selectAllLabel?: string;
  portraits?: boolean;
  emptyMessage?: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const allSelected = selected.length === options.length;
  return (
    <section role="group" aria-label={label} className={s.group}>
      <div>
        <h3 ref={heading} tabIndex={-1}>
          {label}
        </h3>
        {selectAllLabel && (
          <TextAction
            aria-pressed={allSelected}
            onClick={() => onChange(allSelected ? [] : options.map(({ value }) => value))}
          >
            {selectAllLabel}
            {allSelected && <FiCheck aria-hidden />}
          </TextAction>
        )}
        {selected.length > 0 && (
          <TextAction
            aria-label={"Clear " + label.toLowerCase()}
            onClick={() => {
              heading.current?.focus();
              onChange([]);
            }}
          >
            Clear
          </TextAction>
        )}
      </div>
      {!options.length && <p className={s.notice}>{emptyMessage}</p>}
      <div className={s.options}>
        {options.map(({ value, label, icon, unavailable }) => {
          const active = selected.includes(value);
          return (
            <button
              type="button"
              key={value}
              aria-pressed={active}
              onClick={({ currentTarget }) => {
                if (unavailable) {
                  const neighbor = currentTarget.nextElementSibling ?? currentTarget.previousElementSibling;
                  (neighbor instanceof HTMLElement ? neighbor : heading.current)?.focus();
                }
                onChange(active ? selected.filter((key) => key !== value) : [...selected, value]);
              }}
            >
              {portraits && icon && (
                <span aria-hidden className={s.photo}>
                  {icon}
                </span>
              )}
              <span>{label}</span>
              {active && <FiCheck aria-hidden />}
            </button>
          );
        })}
      </div>
    </section>
  );
}

type Controls = {
  filters: EventFilters;
  staff: Option<string>[] | undefined;
  onApply: (filters: EventFilters) => void;
};

type SheetProps = Controls & { events: FilterEvent[] | undefined; retry?: () => void };

// Opening the sheet should not regroup the timeline or reformat every row.
export function FilterMenu({
  empty,
  emptyAdd,
  trigger,
  onOpen,
  onApply,
  ...props
}: SheetProps & {
  empty: boolean;
  emptyAdd: React.RefObject<HTMLButtonElement>;
  trigger: React.Ref<HTMLButtonElement>;
  onOpen: () => void;
}) {
  const [open, setOpen] = useState(false);
  useDirectSheetBack(open, setOpen);
  const router = useRouter();
  useEffect(() => {
    if (!open) return;
    // Browser Back dismisses the draft without leaving Events and losing
    // the search, applied filters or scroll position.
    const restoreRoute = rememberRoute();
    router.beforePopState(({ as }) => {
      if (as === router.asPath) return true;
      restoreRoute();
      setOpen(false);
      return false;
    });
    return () => router.beforePopState(() => true);
  }, [open, router]);
  useFocusFallback(open || selectionCount(props.filters) > 0, emptyAdd);
  // A delayed read may finish after the user has started editing a draft.
  if (empty && !open) return null;
  return (
    <>
      <FilterButton
        trigger={trigger}
        filters={props.filters}
        onOpen={() => {
          onOpen();
          setOpen(true);
        }}
      />
      {open && (
        <EventFilterSheet
          {...props}
          onDismiss={() => setOpen(false)}
          onApply={(next) => {
            setOpen(false);
            onApply(next);
          }}
        />
      )}
    </>
  );
}

// Mount for one editing session. All dismissal paths simply unmount this draft.
export function EventFilterSheet({
  filters,
  staff,
  events,
  retry,
  onDismiss,
  onApply,
}: SheetProps & { onDismiss: () => void }) {
  const [draft, setDraft] = useState(filters);
  const footer = useRef<HTMLElement>(null);
  const preview = events && filterEvents(events, draft);
  const count = preview?.matches.length;
  const missing = staff ? draft.staff.filter((id) => !staff.some(({ value }) => value === id)) : [];
  return (
    <BottomSheet
      open
      title="Filters"
      onDismiss={onDismiss}
      headerAction={<TextAction onClick={() => setDraft(noFilters)}>Clear all</TextAction>}
      footer={
        <footer className={s.results} ref={footer} tabIndex={-1}>
          {!!preview?.unavailable && <VisitNotice count={preview.unavailable} />}
          {retry ? (
            <>
              <p role="alert">Couldn’t load events. Check your connection.</p>
              <Button
                onClick={() => {
                  footer.current?.focus();
                  retry();
                }}
              >
                Try again
              </Button>
            </>
          ) : (
            <Button disabled={!preview} onClick={() => onApply(draft)}>
              <span aria-live="polite" aria-atomic="true">
                {count === undefined
                  ? "Loading events…"
                  : "Show " + count + (count === 1 ? " event" : " events")}
              </span>
            </Button>
          )}
        </footer>
      }
    >
      <div className={s.groups}>
        <FilterGroup
          label="Sales associate"
          options={[
            ...(staff ?? []),
            ...missing.map((value) => ({ value, label: unavailableAssociate, unavailable: true })),
          ]}
          emptyMessage={staff ? "No associates" : retry ? "Couldn’t load associates." : "Loading associates…"}
          selected={draft.staff}
          portraits
          onChange={(staff) => setDraft({ ...draft, staff })}
        />
        <FilterGroup
          label="Inquiry stage"
          selectAllLabel="All stages"
          options={stages}
          selected={draft.stage}
          onChange={(stage) => setDraft({ ...draft, stage })}
        />
        <FilterGroup
          label="Site visit"
          options={visits}
          selected={draft.visit}
          onChange={(visit) => setDraft({ ...draft, visit })}
        />
        <FilterGroup
          label="Date status"
          options={dateStatuses}
          selected={draft.date}
          onChange={(date) => setDraft({ ...draft, date })}
        />
      </div>
    </BottomSheet>
  );
}

export function ActiveFilters({ filters, staff, onApply }: Controls) {
  if (!selectionCount(filters)) return null;
  const allStages = filters.stage.length === stages.length;
  const stageChips: Option<string>[] = allStages
    ? [{ value: "all", label: "All stages" }]
    : stages.filter(({ value }) => filters.stage.includes(value));
  const chips: Option<string>[] = [
    ...visits.filter(({ value }) => filters.visit.includes(value)),
    ...dateStatuses.filter(({ value }) => filters.date.includes(value)),
  ];
  return (
    <div className={s.active} role="group" aria-label="Active filters">
      {filters.staff.length > 0 && (
        <div className={s.people}>
          {filters.staff.map((id) => {
            const person = staff?.find((option) => option.value === id);
            const label = person?.label ?? (staff ? unavailableAssociate : "Selected associate");
            return (
              <span key={id} role="img" aria-label={label}>
                <span aria-hidden>{person?.icon ?? (staff ? "?" : <FiUser />)}</span>
              </span>
            );
          })}
        </div>
      )}
      {stageChips.map(({ value, label, icon }) => (
        <button
          key={value}
          type="button"
          className={s.remove}
          aria-label={"Remove " + label + " filter"}
          onClick={() =>
            onApply({
              ...filters,
              stage: allStages ? [] : filters.stage.filter((stage) => stage !== value),
            })
          }
        >
          <span className={s.chip} data-value={value}>
            {icon}
            {label}
            <FiX aria-hidden />
          </span>
        </button>
      ))}
      {chips.map(({ value, label, icon }) => (
        <span key={value} className={s.chip} data-value={value}>
          {icon}
          {label}
        </span>
      ))}
      <TextAction onClick={() => onApply(noFilters)}>Clear all</TextAction>
    </div>
  );
}

export function VisitNotice({ count }: { count: number }) {
  return (
    <p role="status" className={s.notice}>
      Visit details unavailable for {count} {count === 1 ? "event" : "events"}. Only known matches are shown.
    </p>
  );
}

export function FilterEmpty({ onReset, unavailable }: { onReset: () => void; unavailable?: boolean }) {
  return (
    <div className={s.empty}>
      <h2>{unavailable ? "No confirmed matches" : "No matching events"}</h2>
      <TextAction onClick={onReset}>Reset filters</TextAction>
    </div>
  );
}
