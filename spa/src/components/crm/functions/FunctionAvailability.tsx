import React, { useState } from "react";
import { FiCheck, FiClock, FiInfo, FiLock } from "react-icons/fi";
import { isBookingId, type Availability, type VenueAvailability } from "../../../utils/lib/crm/bookingLinks";
import type { FunctionDraft } from "../../../utils/lib/crm/functions";
import { india } from "../../../utils/lib/crm/today";
import { BottomSheet, Button, ReviewRow, ReviewSection } from "../ui";
import ui from "../ui/ui.module.css";
import s from "./functions.module.css";

export type AvailabilityView = {
  data: Availability | "offline" | null | undefined;
  refresh?: () => void;
};

const list = new Intl.ListFormat("en-GB");

function guidance(item: FunctionDraft) {
  const missing = [];
  if (!item.choices.venues.length) missing.push("a venue");
  if (!item.event_date) missing.push("a date");
  if (!item.start_time) missing.push("a start time");
  if (!item.end_time) missing.push("an end time");
  if (missing.length) return "Add " + list.format(missing) + " to check availability.";
  if (item.start_time === item.end_time) return "Check the times. Start and end are the same.";
  if (item.start_time > item.end_time) return "Check the end date in Booking. This may run overnight.";
}

type Hold = Extract<VenueAvailability, { holder: string | null }>;

function HoldDetails({ venue, hold }: { venue: string; hold: Hold }) {
  const [open, setOpen] = useState(false);
  const start = india(hold.start);
  const end = india(hold.end);
  const day = "ddd, D MMM YYYY";
  const date = start.isSame(end, "day") ? start.format(day) : start.format(day) + " – " + end.format(day);
  return (
    <>
      <Button
        tone="secondary"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      >
        View details
      </Button>
      <BottomSheet
        open={open}
        title={hold.holder ? "Held by " + hold.holder : "Hold details"}
        onDismiss={() => setOpen(false)}
        footer={<Button onClick={() => setOpen(false)}>Done</Button>}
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
        </div>
      </BottomSheet>
    </>
  );
}

const icons = {
  available: FiCheck,
  held_here: FiClock,
  held: FiLock,
  held_elsewhere: FiLock,
  booked: FiLock,
  unknown: FiInfo,
};

function Status({ kind = "unknown", children }: { kind?: keyof typeof icons; children: React.ReactNode }) {
  const Icon = icons[kind];
  return (
    <div className={s.availability} data-state={kind} aria-live="polite">
      <Icon aria-hidden />
      <span>{children}</span>
    </div>
  );
}

function VenueStatus({ venue, result }: { venue: string; result?: VenueAvailability }) {
  switch (result?.kind) {
    case "available":
      return <Status kind="available">Available</Status>;
    case "unsupported":
      return <Status>Booking has no matching venue for {venue}.</Status>;
    case "review":
      return <Status>Couldn’t verify this time. Check the reservation in Booking.</Status>;
    case "booked":
      if (!isBookingId(result.bookingId)) break;
      return (
        <>
          <Status kind="booked">Booked</Status>
          <a
            className={ui.button}
            data-tone="secondary"
            href={"/protected/booking/" + result.bookingId}
            target="_blank"
            rel="noopener noreferrer"
          >
            View booking ↗
          </a>
        </>
      );
    case "held_here":
    case "held_elsewhere":
    case "held": {
      if (
        !(Date.parse(result.start) < Date.parse(result.end)) ||
        (result.holder !== null && typeof result.holder !== "string")
      )
        break;
      const label =
        result.kind === "held_here"
          ? "Held for this event"
          : result.kind === "held_elsewhere"
            ? "Held for another event"
            : "Held in Booking";
      return (
        <>
          <Status kind={result.kind}>
            {label}
            {result.holder ? " by " + result.holder : " · Rep unknown"}
          </Status>
          {result.kind !== "held_here" && <HoldDetails venue={venue} hold={result} />}
        </>
      );
    }
  }
  return <Status>Couldn’t check availability.</Status>;
}

export function FunctionAvailability({
  item,
  data,
}: {
  item: FunctionDraft;
  data: AvailabilityView["data"];
}) {
  const prompt = guidance(item);
  if (prompt) return <Status>{prompt}</Status>;
  if (data === "offline") return <Status>Offline. Reconnect to check availability.</Status>;
  if (data === undefined) return <Status>Checking availability…</Status>;
  const results = data?.[item.key];
  if (!results) return <Status>Couldn’t check availability.</Status>;
  const venues = item.choices.venues;
  return (
    <>
      {venues.map((venue) => (
        <div className={s.venue} key={venue} role="group" aria-label={venue + " availability"}>
          {venues.length > 1 && <strong>{venue}</strong>}
          <VenueStatus venue={venue} result={results[venue]} />
        </div>
      ))}
    </>
  );
}
