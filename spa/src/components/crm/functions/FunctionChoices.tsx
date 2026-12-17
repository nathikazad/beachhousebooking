import React from "react";
import { CheckboxTile, ReviewRow, ReviewSection, SegmentedControl, TextAreaField } from "../ui";
import type { FunctionInput } from "../../../utils/lib/crm/contracts";
import { orderFunctions } from "../../../utils/lib/crm/functions";
import {
  ANSWERS,
  combinedServices,
  SERVICES,
  VENUES,
  type FunctionChoices as Choices,
} from "../../../utils/lib/crm/functionChoices";
import s from "./choices.module.css";

// The form groups shorter labels together. Keep the saved retry order in VENUES.
const displayOrder = {
  "Blue House": 1,
  "Glass House": 2,
  "Meadow Lane": 3,
  "Villa Armati": 4,
  Annex: 5,
  "Le Chalet": 6,
  Daffodil: 7,
};
const formVenues = [...VENUES].sort((a, b) => displayOrder[a] - displayOrder[b]);

export function FunctionChoices({
  value,
  venuesLocked,
  onChange,
  stayAnswerName,
  children,
}: {
  value: Choices;
  venuesLocked?: boolean;
  onChange: (next: Choices) => void;
  stayAnswerName?: string;
  children?: React.ReactNode;
}) {
  return (
    <>
      <section aria-label="Venues">
        <div className={s.title}>
          <h3>Venues</h3>
          <span>{venuesLocked ? "Locked" : "Select all that apply"}</span>
        </div>
        <div className={s.venues}>
          {formVenues.map((venue) => (
            <CheckboxTile
              key={venue}
              label={venue}
              disabled={venuesLocked}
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
            name={key === "stay_requested" ? stayAnswerName : undefined}
            label={label}
            options={ANSWERS}
            value={value[key]}
            onChange={(answer) => onChange({ ...value, [key]: answer })}
            onClear={() => onChange({ ...value, [key]: null })}
          />
        ))}
      </section>
      {children}
      <TextAreaField
        label="Service notes · Optional"
        rows={2}
        value={value.service_notes ?? ""}
        onChange={(event) => onChange({ ...value, service_notes: event.target.value })}
      />
    </>
  );
}

type SummaryItem = Pick<FunctionInput, "name" | "event_date" | "start_time" | "choices">;

export function ServicesSummary({ items }: { items: readonly SummaryItem[] }) {
  if (!items.length) return null;
  return (
    <ReviewSection title="Services">
      {combinedServices(orderFunctions(items)).map(({ key, label, value }) => (
        <ReviewRow key={key} label={label} value={value} />
      ))}
    </ReviewSection>
  );
}
