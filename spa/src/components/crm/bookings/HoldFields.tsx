import React from "react";
import type { MissingDetails, HoldReview } from "../../../utils/lib/crm/holds";
import { VENUES } from "../../../utils/lib/crm/functionChoices";
import { bookingProperty } from "../../../utils/lib/crm/bookingLinks";
import type { EventRecord } from "../../../utils/lib/crm/reads";
import { india } from "../../../utils/lib/crm/today";
import { CheckboxTile, FormHint, ReviewRow, ReviewSection, TextField } from "../ui";
import s from "./bookings.module.css";

type Item = EventRecord["functions"][number];
const bookable = VENUES.filter(bookingProperty);
const unavailable = VENUES.filter((venue) => !bookable.includes(venue));
export type Answers = Omit<MissingDetails, "guest_count"> & { guest_count?: string };

export function answersFor(item: Item, answers: Answers) {
  const fill: MissingDetails = {};
  if (!item.event_date) fill.event_date = answers.event_date;
  if (!item.start_time) fill.start_time = answers.start_time;
  if (!item.end_time) fill.end_time = answers.end_time;
  if (!item.choices?.venues.length) fill.venues = answers.venues;
  if (item.guest_count === null) {
    if (!answers.guest_count || !/^\d+$/.test(answers.guest_count) || +answers.guest_count > 2147483647)
      return;
    fill.guest_count = +answers.guest_count;
  }
  const start = item.start_time || fill.start_time;
  const end = item.end_time || fill.end_time;
  if (
    !(item.event_date || fill.event_date) ||
    !start ||
    !end ||
    end.slice(0, 5) <= start.slice(0, 5) ||
    !(item.choices?.venues.length || fill.venues?.length)
  )
    return;
  return fill;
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
  const venues = answers.venues ?? [];
  const start = item.start_time || answers.start_time;
  const end = item.end_time || answers.end_time;
  const guests = answers.guest_count ?? "";
  return (
    <fieldset disabled={disabled} className={s.stack}>
      <legend>{item.name} · Missing details</legend>
      {!item.choices?.venues.length && (
        <div className={s.venues} role="group" aria-label="Venues">
          {bookable.map((venue) => (
            <CheckboxTile
              key={venue}
              label={venue}
              checked={venues.includes(venue)}
              onChange={(e) =>
                onChange({
                  ...answers,
                  venues: e.target.checked ? [...venues, venue] : venues.filter((v) => v !== venue),
                })
              }
            />
          ))}
        </div>
      )}
      {!item.choices?.venues.length && unavailable.length > 0 && (
        <FormHint>Booking has no matching venue for {unavailable.join(", ")}.</FormHint>
      )}
      {!item.event_date && (
        <TextField
          label="Date"
          type="date"
          required
          value={answers.event_date ?? ""}
          onChange={(e) => onChange({ ...answers, event_date: e.target.value })}
        />
      )}
      {!item.start_time && (
        <TextField
          label="Start time"
          type="time"
          required
          value={answers.start_time ?? ""}
          onChange={(e) => onChange({ ...answers, start_time: e.target.value })}
        />
      )}
      {!item.end_time && (
        <TextField
          label="End time"
          type="time"
          required
          value={answers.end_time ?? ""}
          onChange={(e) => onChange({ ...answers, end_time: e.target.value })}
        />
      )}
      {start && end && end.slice(0, 5) <= start.slice(0, 5) && (
        <p role="alert">Choose an end time later on the same day.</p>
      )}
      {item.guest_count === null && (
        <TextField
          label="Guests"
          inputMode="numeric"
          required
          value={guests}
          error={
            guests && (!/^\d+$/.test(guests) || +guests > 2147483647)
              ? "Enter a whole number of guests."
              : undefined
          }
          onChange={(e) => onChange({ ...answers, guest_count: e.target.value })}
        />
      )}
      <FormHint>These answers will be saved with the hold.</FormHint>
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
