import React from "react";
import { CheckboxTile, ReviewRow, ReviewSection, SegmentedControl, TextAreaField } from "../ui";
import {
  ANSWERS,
  combinedServices,
  SERVICES,
  VENUES,
  type FunctionChoices as Choices,
} from "../../../utils/lib/crm/functionChoices";
import s from "./choices.module.css";

export function FunctionChoices({ value, onChange }: { value: Choices; onChange: (next: Choices) => void }) {
  return (
    <>
      <section aria-label="Venues">
        <div className={s.title}>
          <h3>Venues</h3>
          <span>Select all that apply</span>
        </div>
        <div className={s.venues}>
          {VENUES.map((venue) => (
            <CheckboxTile
              key={venue}
              label={venue}
              checked={value.venues.includes(venue)}
              onChange={(event) => {
                const venues = VENUES.filter((name) =>
                  name === venue ? event.target.checked : value.venues.includes(name),
                );
                onChange({ ...value, venues });
              }}
            />
          ))}
        </div>
      </section>
      <section aria-label="Services">
        <div className={s.title}>
          <h3>Services</h3>
        </div>
        {SERVICES.map(({ key, label }) => (
          <SegmentedControl
            inline
            key={key}
            label={label}
            options={ANSWERS}
            value={value[key]}
            onChange={(answer) => onChange({ ...value, [key]: answer })}
          />
        ))}
      </section>
      <TextAreaField
        label="Service notes · Optional"
        rows={2}
        value={value.service_notes ?? ""}
        onChange={(event) => onChange({ ...value, service_notes: event.target.value })}
      />
    </>
  );
}

export function ServicesSummary({ items }: { items: readonly { name: string; choices?: Choices }[] }) {
  if (!items.length) return null;
  return (
    <ReviewSection title="Services">
      {combinedServices(items).map(({ key, label, value }) => (
        <ReviewRow key={key} label={label} value={value} />
      ))}
    </ReviewSection>
  );
}
