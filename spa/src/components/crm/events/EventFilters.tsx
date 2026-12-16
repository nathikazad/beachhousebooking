import React, { ReactNode, useState } from "react";
import { FiCheck, FiClock, FiFilter, FiMapPin, FiSlash } from "react-icons/fi";
import {
  type EventFilters,
  type FilterEvent,
  filterEvents,
  noFilters,
  selectionCount,
} from "../../../utils/lib/crm/eventFilters";
import { staffLabel } from "../../../utils/lib/crm/workspace";
import { BottomSheet, Button, TextAction } from "../ui";
import s from "./filters.module.css";

type Option<T extends string> = { value: T; label: string; icon?: ReactNode };
const stages: Option<EventFilters["stage"][number]>[] = [
  { value: "new_inquiry", label: "New inquiry" },
  { value: "quote_sent", label: "Quote sent" },
  { value: "lost", label: "Lost", icon: <FiSlash aria-hidden /> },
];
const visits: Option<EventFilters["visit"][number]>[] = [
  { value: "not_visited", label: "Not visited" },
  { value: "scheduled", label: "Scheduled", icon: <FiClock aria-hidden /> },
  { value: "visited", label: "Visited", icon: <FiMapPin aria-hidden /> },
];

type Owner = {
  owner_staff_id: string;
  owner: { display_name: string };
  ownerPhotoUrl: string | null;
};

// Use the full timeline, including former owners of lost inquiries. Searching
// must not make choices disappear or silently remove an applied selection.
export function staffOptions(
  events: readonly Owner[],
  Portrait: React.ComponentType<{ name: string; url: string | null }>,
) {
  const options = new Map<string, Option<string>>();
  for (const { owner_staff_id: value, owner, ownerPhotoUrl } of events) {
    if (options.has(value)) continue;
    const label = staffLabel(owner.display_name);
    options.set(value, { value, label, icon: <Portrait name={label} url={ownerPhotoUrl} /> });
  }
  return Array.from(options.values()).sort((a, b) => a.label.localeCompare(b.label));
}

export function FilterButton({ filters, onOpen }: { filters: EventFilters; onOpen: () => void }) {
  const count = selectionCount(filters);
  return (
    <button
      type="button"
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
  portraits,
}: {
  label: string;
  options: Option<T>[];
  selected: readonly T[];
  onChange: (values: T[]) => void;
  portraits?: boolean;
}) {
  return (
    <section role="group" aria-label={label} className={s.group}>
      <div>
        <h3>{label}</h3>
        {selected.length > 0 && (
          <TextAction aria-label={"Clear " + label.toLowerCase()} onClick={() => onChange([])}>
            Clear
          </TextAction>
        )}
      </div>
      <div className={s.options}>
        {options.map(({ value, label, icon }) => {
          const active = selected.includes(value);
          return (
            <button
              type="button"
              key={value}
              aria-pressed={active}
              onClick={() =>
                onChange(active ? selected.filter((key) => key !== value) : [...selected, value])
              }
            >
              {portraits && (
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
  staff: Option<string>[];
  onApply: (filters: EventFilters) => void;
};

// Mount for one editing session. All dismissal paths simply unmount this draft.
export function EventFilterSheet({
  filters,
  staff,
  events,
  onDismiss,
  onApply,
}: Controls & { events: FilterEvent[] | undefined; onDismiss: () => void }) {
  const [draft, setDraft] = useState(filters);
  const preview = events && filterEvents(events, draft);
  const count = preview?.matches.length;
  return (
    <BottomSheet
      open
      title="Filters"
      onDismiss={onDismiss}
      headerAction={<TextAction onClick={() => setDraft(noFilters)}>Clear all</TextAction>}
      footer={
        <Button disabled={!preview} onClick={() => onApply(draft)}>
          <span aria-live="polite" aria-atomic="true">
            {count === undefined
              ? "Results unavailable"
              : "Show " + count + (count === 1 ? " event" : " events")}
          </span>
        </Button>
      }
    >
      <div className={s.groups}>
        <FilterGroup
          label="Sales associate"
          options={staff}
          selected={draft.staff}
          portraits
          onChange={(staff) => setDraft({ ...draft, staff })}
        />
        <FilterGroup
          label="Inquiry stage"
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
        {!!preview?.unavailable && <VisitNotice count={preview.unavailable} />}
      </div>
    </BottomSheet>
  );
}

export function ActiveFilters({ filters, staff, onApply }: Controls) {
  if (!selectionCount(filters)) return null;
  const chips = [
    ...stages.filter(({ value }) => filters.stage.includes(value)),
    ...visits.filter(({ value }) => filters.visit.includes(value)),
  ];
  return (
    <div className={s.active} role="group" aria-label="Active filters">
      {filters.staff.length > 0 && (
        <div className={s.people}>
          {filters.staff.map((id) => {
            const person = staff.find((option) => option.value === id);
            return (
              <span key={id} role="img" aria-label={person?.label ?? "Unavailable associate"}>
                <span aria-hidden>{person?.icon ?? "?"}</span>
              </span>
            );
          })}
        </div>
      )}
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

export function FilterEmpty({ onReset }: { onReset: () => void }) {
  return (
    <div className={s.empty}>
      <h2>No matching events</h2>
      <TextAction onClick={onReset}>Reset filters</TextAction>
    </div>
  );
}
