import React, { useRef, useState } from "react";
import { FiClock, FiInfo, FiLock } from "react-icons/fi";
import {
  bookingProperty,
  holdableSlot,
  savedSlot,
  isBookingId,
  type Availability,
  type LinkedPeriod,
  type VenueAvailability,
} from "../../../utils/lib/crm/bookingLinks";
import type { FunctionDraft } from "../../../utils/lib/crm/functions";
import type { HoldAction } from "../../../utils/lib/crm/holds";
import { india } from "../../../utils/lib/crm/today";
import { BottomSheet, Button, ReviewRow, ReviewSection } from "../ui";
import { restoreFocus } from "../ui/layout";
import ui from "../ui/ui.module.css";
import s from "./functions.module.css";
import { LoadingLine } from "../ui/LoadingLine";
import { appUrl } from "../../../../crm-path";

export type AvailabilityView = {
  data: Availability | "offline" | "paused" | null | undefined;
  refresh?: () => void;
  actions?: Record<string, HoldAction>;
  linkedPeriods?: Record<string, LinkedPeriod>;
  bookingGuests?: Record<string, number>;
  locked?: readonly string[];
  closed?: boolean;
  onAction?: (id: string, action: HoldAction, trigger: HTMLElement) => void;
};

// A fresh check temporarily removes the original button. Keep keyboard
// focus on the same saved function unless the rep has already moved on.
export function functionFocus(trigger: HTMLElement) {
  const heading = trigger.closest("[data-saved]")?.querySelector("h3");
  return () =>
    setTimeout(() => {
      if (document.activeElement === document.body) restoreFocus(trigger.isConnected ? trigger : heading);
    }, 0);
}

const list = new Intl.ListFormat("en-GB");

function guidance(item: FunctionDraft) {
  const missing = [];
  if (!item.choices.venues.length) missing.push("a venue");
  if (!item.start_time) missing.push("a start time");
  if (!item.end_time) missing.push("an end time");
  if (missing.length) {
    const unsupported = item.choices.venues.filter((v) => !bookingProperty(v));
    if (unsupported.length) return "Booking has no matching venue for " + list.format(unsupported) + ".";
    return "Add " + list.format(missing) + " to check availability.";
  }
  if (item.start_time === item.end_time) return "Check the times. Start and end are the same.";
  if (item.start_time > item.end_time) return "Check the end date in Booking. This may run overnight.";
}

type Hold = Extract<VenueAvailability, { holder: string | null }>;

function validHold(hold: Hold) {
  return (
    Date.parse(hold.start) < Date.parse(hold.end) && (hold.holder === null || typeof hold.holder === "string")
  );
}

// Booking parses its route ID as a number, so a rounded ID would open another reservation.
function opensInBooking(id: string) {
  return isBookingId(id) && Number.isSafeInteger(Number(id));
}

// The reservation opens in a new window at Booking's own address, so an
// installed CRM never shows Booking pages inside its own window.
function BookingLink({ id }: { id: string }) {
  if (!opensInBooking(id)) return null;
  return (
    <a
      className={ui.button}
      data-tone="secondary"
      href={appUrl("/protected/booking/" + id, location)}
      target="_blank"
      rel="noopener noreferrer"
    >
      View booking ↗
    </a>
  );
}

function HoldDetails({ venue, hold, refresh }: { venue: string; hold: Hold; refresh?: () => void }) {
  const [open, setOpen] = useState(false);
  const returnFocus = useRef<() => void>();
  const start = india(hold.start);
  const end = india(hold.end);
  const day = "ddd, D MMM YYYY";
  const date = start.isSame(end, "day") ? start.format(day) : start.format(day) + " – " + end.format(day);
  function close() {
    returnFocus.current?.();
    setOpen(false);
    refresh?.();
  }
  return (
    <>
      <Button
        tone="secondary"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          returnFocus.current = functionFocus(event.currentTarget);
          setOpen(true);
        }}
      >
        View details
      </Button>
      <BottomSheet
        open={open}
        title={hold.holder ? "Held by " + hold.holder : "Hold details"}
        onDismiss={close}
        footer={<Button onClick={close}>Done</Button>}
      >
        <div data-crm-booking className={s.holdDetails}>
          <p>
            {hold.kind === "held_elsewhere"
              ? "This time is on hold for another event."
              : "This hold isn’t linked to this function."}{" "}
            Check with {hold.holder || "the team"} before offering it.
          </p>
          <ReviewSection title={venue}>
            <ReviewRow label="Held by" value={hold.holder || "Rep unknown"} />
            <ReviewRow label="Date" value={date} />
            <ReviewRow label="Time" value={start.format("h:mm a") + " – " + end.format("h:mm a") + " IST"} />
            <ReviewRow label="Status" value="Preconfirmed" />
          </ReviewSection>
          {hold.bookingId && <BookingLink id={hold.bookingId} />}
        </div>
      </BottomSheet>
    </>
  );
}

const icons = {
  held_here: FiClock,
  held: FiLock,
  held_elsewhere: FiLock,
  booked: FiLock,
  unknown: FiInfo,
};

function Status({ kind = "unknown", venue, children }: {
  kind?: keyof typeof icons;
  venue?: string;
  children: React.ReactNode;
}) {
  const Icon = icons[kind];
  return (
    <div className={s.availability} data-state={kind} aria-live="polite">
      <Icon aria-hidden />
      <span>
        {venue && <strong>{venue} · </strong>}
        {children}
      </span>
    </div>
  );
}

function VenueStatus({
  venue,
  result,
  showVenue,
  confirmedHere,
  refresh,
}: {
  venue: string;
  result?: VenueAvailability;
  showVenue: boolean;
  confirmedHere: boolean;
  refresh?: () => void;
}) {
  const name = showVenue ? venue : undefined;
  switch (result?.kind) {
    case "unsupported":
      return <Status>Booking has no matching venue for {venue}.</Status>;
    case "review":
      return <Status venue={name}>Couldn’t verify this time. Check the reservation in Booking.</Status>;
    case "booked":
      if (!isBookingId(result.bookingId)) break;
      if (!opensInBooking(result.bookingId))
        return <Status venue={name} kind="booked">Booked · Check the reservation in Booking.</Status>;
      return (
        <>
          <Status venue={name} kind="booked">{confirmedHere ? "Confirmed" : "Booked"}</Status>
          <BookingLink id={result.bookingId} />
        </>
      );
    case "held_here":
    case "held_elsewhere":
    case "held": {
      if (!validHold(result)) break;
      const label =
        result.kind === "held_here"
          ? "Held for this event"
          : result.kind === "held_elsewhere"
            ? "Held for another event"
            : "Held in Booking";
      return (
        <>
          <Status venue={name} kind={result.kind}>
            {label}
            {result.holder ? " by " + result.holder : " · Rep unknown"}
          </Status>
          {result.kind !== "held_here" && <HoldDetails venue={venue} hold={result} refresh={refresh} />}
        </>
      );
    }
  }
  return <Status venue={name}>Couldn’t check availability.</Status>;
}

// A single mapped venue can be checked even if a different venue prevents a hold.
export function canRefresh(item: FunctionDraft, view: AvailabilityView) {
  if (view.locked?.includes(item.key) || view.linkedPeriods?.[item.key]) return true;
  return !view.closed && savedSlot(item.event_date, item.start_time, item.end_time)
    && item.choices.venues.some(bookingProperty);
}

export function FunctionAvailability({
  item,
  data,
  actions,
  linkedPeriods,
  locked,
  closed,
  onAction,
  refresh,
}: {
  item: FunctionDraft;
} & AvailabilityView) {
  const period = linkedPeriods?.[item.key];
  const linked = locked?.includes(item.key);
  if (!period && (!item.event_date || (closed && !linked)))
    return linked ? <Status>Check the linked reservation in Booking. The exact slot is unclear.</Status> : null;
  const prompt = !period && guidance(item);
  const action = actions?.[item.key];
  function open(event: React.MouseEvent<HTMLButtonElement>) {
    if (action) {
      event.currentTarget.focus({ preventScroll: true });
      onAction?.(item.key, action, event.currentTarget);
    }
  }
  if (prompt)
    return (
      <Status>{linked ? "Check the linked reservation in Booking. The exact slot is unclear." : prompt}</Status>
    );
  if (data === "offline") return <Status>Offline. Reconnect to check availability.</Status>;
  if (data === "paused") return <Status>Finish editing to refresh availability.</Status>;
  if (data === undefined) return <LoadingLine />;
  const results = data?.[item.key];
  if (!results) return <Status>Couldn’t check availability.</Status>;
  const venues = period?.venues ?? item.choices.venues;
  if (!venues.length) return <Status>Couldn’t check availability.</Status>;
  const exceptions = venues.filter((venue) => results[venue]?.kind !== "available");
  return (
    <>
      {!exceptions.length && (
        <span className="sr-only" role="status">
          {venues.length === 1 ? "Available" : "All venues available"}
        </span>
      )}
      {exceptions.map((venue) => (
        <div className={s.venue} key={venue} role="group" aria-label={venue + " availability"}>
          <VenueStatus confirmedHere={!!linked || !!period} venue={venue} showVenue={venues.length > 1} result={results[venue]} refresh={refresh} />
        </div>
      ))}
      {action === "hold" && onAction && !closed && !linked && !period && !exceptions.length &&
        holdableSlot(item.event_date, item.start_time, item.end_time, venues) && (
        <Button onClick={open}>Hold date</Button>
      )}
      {action === "release_hold" &&
        onAction &&
        venues.every((v) => {
          const slot = results[v];
          return slot?.kind === "held_here" && validHold(slot);
        }) && (
          <Button tone="secondary" onClick={open}>
            Release hold
          </Button>
        )}
      {actions && !action && venues.some((v) => results[v]?.kind === "held_here") && (
        <Status>Check all affected dates and venues in Booking before releasing this hold.</Status>
      )}
    </>
  );
}
