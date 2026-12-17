import React from "react";
import { bookingStatus, propertyName, type Link, type Reservation } from "../../../utils/lib/crm/bookingLinks";
import { functionDraft, scheduleLabel } from "../../../utils/lib/crm/functions";
import type { handoffFunctions } from "../../../utils/lib/crm/handoff";
import { india } from "../../../utils/lib/crm/today";
import s from "./bookings.module.css";

type Rows = ReturnType<typeof handoffFunctions>;

export function functionLabel(row: Rows[number]) {
  return [
    row.number + ". " + row.name,
    scheduleLabel(functionDraft(row)),
    ...(row.choices?.venues ?? []),
  ].join(" · ");
}

export function Details({ booking }: { booking: Reservation }) {
  const when = (value: string) => (value ? india(value).format("D MMM YYYY, h:mm a") : "Unknown");
  return (
    <>
      <strong>{bookingStatus(booking.status)}</strong>
      <p>
        {booking.name} · {booking.phone}
      </p>
      {booking.periods.map((period, i) => (
        <div key={i}>
          <p>{[period.name, ...(period.properties ?? []).map(propertyName)].filter(Boolean).join(" · ")}</p>
          <p>
            {when(period.start)} – {when(period.end)} IST
          </p>
        </div>
      ))}
    </>
  );
}

export function invalidFunctions(link: Link) {
  return link.current.filter((id) => !link.covered.includes(id));
}

export function BookingCard({
  link,
  rows,
  children,
}: {
  link: Link;
  rows: Rows;
  children?: React.ReactNode;
}) {
  const invalid = invalidFunctions(link);
  const retired = link.functions.filter((id) => !link.current.includes(id));
  function group(label: string, ids: string[], className?: string) {
    if (!ids.length) return null;
    return (
      <div className={className}>
        <h4>{label}</h4>
        {rows
          .filter((row) => ids.includes(row.id))
          .map((row) => (
            <p key={row.id}>{functionLabel(row)}</p>
          ))}
        {ids
          .filter((id) => !rows.some((row) => row.id === id))
          .map((id) => (
            <p key={id}>{link.names[id] || "Unknown function"} · Removed</p>
          ))}
      </div>
    );
  }
  return (
    <article className={s.card}>
      <h3>
        Booking #{link.id}
        {link.retired && " · Previous link"}
      </h3>
      {link.booking ? <Details booking={link.booking} /> : <strong>Booking unavailable</strong>}
      <p>Verified as {bookingStatus(link.verified_status)} when linked</p>
      {group("Covered", link.covered)}
      {group("Needs review", invalid, s.review)}
      {invalid.length > 0 && (
        <p>
          CRM can’t verify coverage for these functions. Check the status, contact, dates, times and
          venues in Booking.
        </p>
      )}
      {group("Retired", retired)}
      {children}
    </article>
  );
}
