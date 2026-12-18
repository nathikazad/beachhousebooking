import React from "react";
import type { MissingDetails, HoldReview } from "../../../utils/lib/crm/holds";
import { bookingProperty, savedSlot } from "../../../utils/lib/crm/bookingLinks";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { india } from "../../../utils/lib/crm/today";
import { FormHint, ReviewRow, ReviewSection, TextField } from "../ui";
import s from "./bookings.module.css";

type Item = EventRecord["functions"][number];
export type Answers = { guest_count?: string };

export function answersFor(item: Item, answers: Answers): MissingDetails | undefined {
  if (!savedSlot(item.event_date, item.start_time, item.end_time) ||
      !item.choices?.venues.length || !item.choices.venues.every(bookingProperty)) return;
  if (item.guest_count !== null) return {};
  if (answers.guest_count && /^\d+$/.test(answers.guest_count) && +answers.guest_count <= 2147483647)
    return { guest_count: +answers.guest_count };
}

export function MissingFields({
  item,
  answers,
  onChange,
  disabled,
}: {
  item: Item;
  answers: Answers;
  onChange: (answers: Answers) => void;
  disabled: boolean;
}) {
  const guests = answers.guest_count ?? "";
  return (
    <fieldset disabled={disabled} className={s.stack}>
      <legend>{item.name} · Missing details</legend>
      <TextField
        label="Guests"
        inputMode="numeric"
        required
        value={guests}
        error={guests && (!/^\d+$/.test(guests) || +guests > 2147483647)
          ? "Enter a whole number of guests." : undefined}
        onChange={(e) => onChange({ guest_count: e.target.value })}
      />
      <FormHint>The guest count will be saved with the hold.</FormHint>
    </fieldset>
  );
}

export function ReviewedSlots({ review }: { review: HoldReview }) {
  return (
    <>
      {review.periods.map((period, index) => {
        const start = india(period.start);
        const end = india(period.end);
        const format = "ddd, D MMM YYYY";
        const date = start.format(format) + (start.isSame(end, "day") ? "" : " – " + end.format(format));
        return period.functions.map((item) => (
          <ReviewSection key={index + item.id} title={[item.name, ...period.venues].join(" · ")}>
            <ReviewRow label="Date" value={date} />
            <ReviewRow label="Time" value={start.format("h:mm a") + " – " + end.format("h:mm a") + " IST"} />
            <ReviewRow label="Customer" value={review.customer} />
            <ReviewRow
              label={item.bookingGuests === undefined ? "Guests" : "Requested guests"}
              value={item.guests ?? "Not recorded"}
            />
            {item.bookingGuests !== undefined && (
              <ReviewRow label="Guests in Booking" value={item.bookingGuests} />
            )}
          </ReviewSection>
        ));
      })}
      {review.action === "hold" ? (
        <p>This blocks the date in Booking. You can confirm the booking later.</p>
      ) : (
        <p>
          Other customers will be able to book {review.periods.length > 1 ? "these slots" : "this slot"}. The
          reservation returns to Inquiry. The customer’s notes and history stay here.
        </p>
      )}
      {review.converts && (
        <FormHint>
          All functions will be covered. This will convert the event and close its open follow-ups and planned
          visits.
        </FormHint>
      )}
    </>
  );
}
